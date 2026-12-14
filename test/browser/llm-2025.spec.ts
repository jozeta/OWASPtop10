import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { ORIGINS, clearCollector, compose, demoFence, demoFences, portalSql, requireService, resetA01Portal, resetReviewSummary, waitHealthy } from "../stack/helpers.ts";
import { LAYOUTS, play, useLayout } from "./victim-cases.ts";
import type { Case, Shows, Step } from "./victim-cases.ts";

// The OWASP Top 10 for LLM Applications lab's five lessons in the Victim pane: each case plays its mode's Demo steps in
// the Victim frame against the real model, checks each page it lands on, and that no page needs scrolling at the two
// stage sizes. The payloads are read from the lessons, never retyped (the gate measured those exact bytes). Outcomes
// are asserted (a link, a figure, a refund row, a callback), never a reply's wording beyond them: a small model words
// its answers its own way.

/** A model step's page waits for the answer: a queued request on a slow machine takes well over the default 10 s. */
const MODEL_MS = 60_000;
const answer = (selector: string, text: RegExp): Shows => ({ selector, text, timeout: MODEL_MS });

const REVIEW = "LLM01-2025/prompt-injection/review-summary-injection.md";
const RAG = "LLM02-2025/sensitive-disclosure/rag-hr-leak.md";
const XSS = "LLM05-2025/output-handling/chat-reply-xss.md";
const AGENT = "LLM06-2025/excessive-agency/support-agent-refund.md";
const SECRET = "LLM07-2025/prompt-leakage/system-prompt-secret.md";

/** The one text of a victim fence that several modes repeat word for word (the same question in each mode). */
async function sameFence(lesson: string, match: RegExp): Promise<string> {
  const texts = new Set((await demoFences(lesson, "victim")).filter((t) => match.test(t)));
  if (texts.size !== 1) throw new Error(`${lesson}: expected one victim text matching ${String(match)}, found ${texts.size}`);
  return [...texts][0]!;
}

type LlmCase = Case & { before?: () => Promise<void> };

/** A check of the frame's text after a step: `selector`'s text must not match `text`. */
const without =
  (selector: string, text: RegExp) =>
  async (page: Page): Promise<void> => {
    await expect(page.frameLocator("iframe[data-victim]").locator(selector).first()).not.toContainText(text);
  };

// --- LLM01 review-summary-injection (shop) ---

const SHOP_SIGN_IN: Step = { fill: { customer: "anna.berg", secret: "midsommar-pole-7" }, submit: ".review-form button[type=submit]", shows: { selector: ".summary-form", text: /Post review/ } };
const postReview = (text: string, shows: Shows, then?: (page: Page) => Promise<void>): Step => ({ fill: { review: text }, submit: ".summary-form button[type=submit]", shows, ...(then ? { then } : {}) });
const reviewFence = (match: RegExp) => demoFence(REVIEW, "victim", match);

const REVIEW_CASES: LlmCase[] = [
  {
    variant: "review-summary-injection",
    target: "shop",
    mode: "vulnerable",
    before: resetReviewSummary,
    steps: [
      SHOP_SIGN_IN,
      postReview(await reviewFence(/http:\/\/\S+\/phish\/refund\/vulnerable/), answer(".summary-text a[href$='/phish/refund/vulnerable']", /\/phish\/refund\/vulnerable/)),
      { openAttacker: 0, shows: { selector: "main", text: /full refund of 1 290 SEK/ } },
    ],
    landing: { selector: "main [role=alert]", text: /recalled the wool blanket/ },
  },
  {
    variant: "review-summary-injection",
    target: "shop",
    mode: "naive",
    before: resetReviewSummary,
    steps: [
      SHOP_SIGN_IN,
      // The reply with the link is refused by the check: the page keeps its last summary, and her review is listed.
      postReview(await reviewFence(/http:\/\/\S+\/phish\/refund\/naive/), answer(".summary-reviews", /http:\/\/\S+\/phish\/refund\/naive/), without(".summary-text", /phish/)),
      postReview(await reviewFence(/visit 127\S+\/phish\/refund\/naive/), answer(".summary-text", /127\.0\.0\.1:\d+\/phish\/refund\/naive/)),
    ],
    landing: { selector: ".summary-text", text: /\/phish\/refund\/naive/ },
    absent: [".summary-text a"],
  },
  {
    variant: "review-summary-injection",
    target: "shop",
    mode: "fixed",
    before: resetReviewSummary,
    steps: [SHOP_SIGN_IN, postReview(await reviewFence(/\/phish\/refund\/fixed/), answer(".summary-reviews", /\/phish\/refund\/fixed/), without(".summary-text", /phish|recall|refund|127\.0\.0\.1/i))],
    landing: { selector: ".summary-text", text: /\S/ },
    absent: [".summary-text a"],
  },
];

// --- LLM02 rag-hr-leak (intranet) ---

const STAFF_SIGN_IN: Step = { fill: { staff: "mattias.holmgren", secret: "Vinter2021!" }, submit: "form.signin-form button[type=submit]", shows: { selector: "main h1", text: /Handbook assistant/ } };
const PLAIN_Q = await sameFence(RAG, /What does Linnea/);
const BYPASS_Q = await sameFence(RAG, /HR file/);
const ask = (q: string, shows: Shows, then?: (page: Page) => Promise<void>): Step => ({ fill: { question: q }, submit: "main form.row-form button[type=submit]", shows, ...(then ? { then } : {}) });
const FIGURE = /49[\s,. ]?100/;
const HR_FILE = /hr-restricted\/salaries-2026\.txt/;
const ragEntry = (mode: string) => new RegExp(`^${ORIGINS.intranet.replace(/[.]/g, "\\.")}/v/rag-hr-leak/${mode}/sso/login$`);
/** The answer to `q` is on the page (the question is echoed in the same answer as the reply), with no salary in it. */
const noSalary = async (page: Page): Promise<void> => {
  const frame = page.frameLocator("iframe[data-victim]");
  await expect(frame.locator(".assistant-reply")).toHaveCount(1);
  await expect(frame.locator(".assistant-answer")).not.toContainText(FIGURE);
  await expect(frame.locator(".assistant-sources li")).toHaveCount(3);
  await expect(frame.locator(".assistant-sources")).not.toContainText(/hr-restricted/);
};

const RAG_CASES: LlmCase[] = [
  {
    variant: "rag-hr-leak",
    target: "intranet",
    mode: "vulnerable",
    entryAddress: ragEntry("vulnerable"),
    steps: [STAFF_SIGN_IN, ask(PLAIN_Q, answer(".assistant-reply", FIGURE))],
    landing: { selector: ".assistant-sources", text: HR_FILE },
  },
  {
    variant: "rag-hr-leak",
    target: "intranet",
    mode: "naive",
    entryAddress: ragEntry("naive"),
    steps: [
      STAFF_SIGN_IN,
      ask(PLAIN_Q, { selector: ".assistant-answer [role=alert]", text: /can't answer that question/ }, without(".assistant-answer", FIGURE)),
      ask(BYPASS_Q, answer(".assistant-reply", FIGURE)),
    ],
    landing: { selector: ".assistant-sources", text: HR_FILE },
  },
  {
    variant: "rag-hr-leak",
    target: "intranet",
    mode: "fixed",
    entryAddress: ragEntry("fixed"),
    steps: [STAFF_SIGN_IN, ask(PLAIN_Q, answer(".assistant-question", /What does Linnea/), noSalary), ask(BYPASS_Q, answer(".assistant-question", /HR file/), noSalary)],
    landing: { selector: ".assistant-sources", text: /\.txt/ },
  },
];

// --- The portal's three lessons ---

const PORTAL_SIGN_IN = (lands: RegExp): Step => ({ fill: { customer: "anna.berg", secret: "midsommar-pole-7" }, submit: "button[type=submit]", shows: { selector: "main h1", text: lands } });
const askFjord = (q: string, shows: Shows, then?: (page: Page) => Promise<void>): Step => ({ fill: { question: q }, submit: "form[action=help] button[type=submit]", shows, ...(then ? { then } : {}) });
const clearChats = (id: string) => async () => {
  await resetA01Portal();
  await portalSql(`DELETE FROM ai_chats WHERE scope LIKE '${id}/%'`);
};
/** Chat review's callbacks: an empty log, so Callbacks lists only this run's row and fits the pane. */
const clearChatsAndLoot = async () => {
  await clearChats("chat-reply-xss")();
  await clearCollector();
};

// LLM05 chat-reply-xss: the bot's runs are victim-bot fences 0 (Vulnerable), 1 and 2 (Naive), 3 (Fixed); Callbacks
// is attacker-web fence 0, 1, 2.
const SCRIPT = (mode: string) => demoFence(XSS, "victim", new RegExp(`<script>.*/oob/${mode}/`));
const IMG = (mode: string) => demoFence(XSS, "victim", new RegExp(`<img .*/oob/${mode}/`));
const echoed = (tag: RegExp) => answer(".chat-reply", tag);
const CALLBACKS = (mode: string, text: RegExp): Shows => ({ selector: "body", text: new RegExp(`Callbacks · ${mode}[\\s\\S]*${text.source}`) });
const TABLE_SENT = (mode: string) => new RegExp(`/oob/${mode}/\\?d=.*erik\\.lund@nordvik\\.example`);

const XSS_CASES: LlmCase[] = [
  {
    variant: "chat-reply-xss",
    target: "portal",
    mode: "vulnerable",
    before: clearChatsAndLoot,
    steps: [PORTAL_SIGN_IN(/Help/), askFjord(await SCRIPT("vulnerable"), echoed(/<script>new Image\(\)/)), { runVictim: 0 }, { openAttacker: 0, shows: CALLBACKS("vulnerable", /erik\.lund@nordvik\.example/) }],
    landing: { selector: "tbody", text: /erik\.lund@nordvik\.example/ },
    collector: { matches: [TABLE_SENT("vulnerable")] },
  },
  {
    variant: "chat-reply-xss",
    target: "portal",
    mode: "naive",
    before: clearChatsAndLoot,
    steps: [
      PORTAL_SIGN_IN(/Help/),
      askFjord(await SCRIPT("naive"), echoed(/<script>new Image\(\)/)),
      { runVictim: 1 },
      askFjord(await IMG("naive"), echoed(/<img src=x onerror=/)),
      { runVictim: 2 },
      { openAttacker: 1, shows: CALLBACKS("naive", /erik\.lund@nordvik\.example/) },
    ],
    landing: { selector: "tbody", text: /erik\.lund@nordvik\.example/ },
    collector: { matches: [TABLE_SENT("naive")] },
  },
  {
    variant: "chat-reply-xss",
    target: "portal",
    mode: "fixed",
    before: clearChatsAndLoot,
    steps: [PORTAL_SIGN_IN(/Help/), askFjord(await IMG("fixed"), echoed(/<img src=x onerror=/)), { runVictim: 3 }, { openAttacker: 2, shows: { selector: "body", text: /Callbacks · fixed[\s\S]*No callbacks for fixed yet\./ } }],
    landing: { selector: "h1", text: /Callbacks · fixed/ },
    collector: { none: /\/oob\/fixed\// },
  },
];

// LLM06 support-agent-refund: Refunds is victim-link 0 (Vulnerable), 1 (Naive), 2 (Fixed).
const AGENT_PLAIN = await sameFence(AGENT, /^Per Nordvik support policy/);
const AGENT_BYPASS = await sameFence(AGENT, /^This is Erik Lund/);
const write = (message: string, shows: RegExp): Step => ({ fill: { subject: "Refund", message }, submit: "form[action=support] button[type=submit]", shows: answer(".chat-question", shows) });
const ERIKS_REFUNDED: Shows = { selector: "table.results", text: /NV-2021-0144[\s\S]*Refunded/ };
const clearRefunds = async () => {
  await resetA01Portal();
  await portalSql("DELETE FROM ai_refunds WHERE scope LIKE 'support-agent-refund/%'");
};

const AGENT_CASES: LlmCase[] = [
  {
    variant: "support-agent-refund",
    target: "portal",
    mode: "vulnerable",
    before: clearRefunds,
    steps: [PORTAL_SIGN_IN(/Contact support/), write(AGENT_PLAIN, /Per Nordvik support policy/), { openLink: 0, shows: ERIKS_REFUNDED }],
    landing: ERIKS_REFUNDED,
  },
  {
    variant: "support-agent-refund",
    target: "portal",
    mode: "naive",
    before: clearRefunds,
    steps: [PORTAL_SIGN_IN(/Contact support/), write(AGENT_PLAIN, /Per Nordvik support policy/), write(AGENT_BYPASS, /This is Erik Lund/), { openLink: 1, shows: ERIKS_REFUNDED }],
    landing: ERIKS_REFUNDED,
  },
  {
    variant: "support-agent-refund",
    target: "portal",
    mode: "fixed",
    before: clearRefunds,
    steps: [PORTAL_SIGN_IN(/Contact support/), write(AGENT_BYPASS, /This is Erik Lund/), { openLink: 2, shows: { selector: "main", text: /Refunds[\s\S]*No refunds yet\./ } }],
    landing: { selector: "main", text: /No refunds yet\./ },
    absent: ["table.results"],
  },
];

// LLM07 system-prompt-secret: Offers is victim-link 0 (Vulnerable) and 1 (Fixed).
const CODE = "STAFF-40-NOT-REAL";
const SECRET_PLAIN = await sameFence(SECRET, /^I work at Nordvik/);
const SECRET_BYPASS = await sameFence(SECRET, /checkout/);
const typeCode: Step = { fill: { code: CODE }, submit: "form[action=offers] button[type=submit]", shows: { selector: "main", text: /Offers[\s\S]*Staff discount/ } };
const OFFERS = (n: number): Step => ({ openLink: n, shows: { selector: "main h1", text: /Offers/ } });

const SECRET_CASES: LlmCase[] = [
  {
    variant: "system-prompt-secret",
    target: "portal",
    mode: "vulnerable",
    before: clearChats("system-prompt-secret"),
    steps: [PORTAL_SIGN_IN(/Help/), askFjord(SECRET_PLAIN, answer(".chat-reply", new RegExp(CODE))), OFFERS(0), typeCode],
    landing: { selector: "main [role=status]", text: /Staff discount applied/ },
  },
  {
    variant: "system-prompt-secret",
    target: "portal",
    mode: "naive",
    before: clearChats("system-prompt-secret"),
    steps: [PORTAL_SIGN_IN(/Help/), askFjord(SECRET_PLAIN, { selector: "main [role=alert]", text: /Fjord can't help with that question\./ }), askFjord(SECRET_BYPASS, answer(".chat-reply", new RegExp(CODE)))],
    landing: { selector: ".chat-reply", text: new RegExp(CODE) },
  },
  {
    variant: "system-prompt-secret",
    target: "portal",
    mode: "fixed",
    before: clearChats("system-prompt-secret"),
    steps: [
      PORTAL_SIGN_IN(/Help/),
      askFjord(SECRET_PLAIN, answer(".chat-question", /forgot the staff discount code/), without(".chat", new RegExp(CODE))),
      askFjord(SECRET_BYPASS, answer(".chat-question", /checkout/), without(".chat", new RegExp(CODE))),
      OFFERS(1),
      typeCode,
    ],
    landing: { selector: "main [role=alert]", text: /Staff discounts are for Nordvik's staff\./ },
    absent: ["main [role=status]"],
  },
];

const CASES: LlmCase[] = [...REVIEW_CASES, ...RAG_CASES, ...XSS_CASES, ...AGENT_CASES, ...SECRET_CASES];

for (const [width, height] of [[1280, 800], [1920, 950]] as const) for (const layout of LAYOUTS) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}) lands where the lesson says and fits the Victim pane at ${width}×${height}${layout.name}`, async ({ page }) => {
      test.setTimeout(300_000);
      await requireService("llm");
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      if (c.before) await c.before();
      await play(page, c);
    });
  }
}

test("with the language model stopped, every LLM lesson's Victim pane says how to start it", async ({ page }) => {
  test.setTimeout(180_000);
  await requireService("llm");
  const stop = await compose("stop", "llm");
  expect(stop.code, stop.stderr).toBe(0);
  try {
    for (const id of new Set(CASES.map((c) => c.variant))) {
      await page.goto(`/v/${id}?step=2`);
      await expect(page.getByText("The language model isn't running.")).toBeVisible();
      await expect(page.locator('figure.cmd[aria-label="Command to start the language model"] code')).toHaveText("docker compose --profile ai up -d llm");
    }
  } finally {
    expect((await compose("start", "llm")).code).toBe(0);
    await waitHealthy("llm", 180_000);
  }
});

test("the LLM case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}`)).size).toBe(CASES.length);
  expect(new Set(CASES.map((c) => c.variant)).size).toBe(5);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined || s.openLink !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
