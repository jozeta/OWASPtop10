// The guided presentation (projector mode, the Demo step): Next and Back step through the lesson's own
// Demo fences, the step's real figure sits in the guide card, and a pointer "clicks" the real control.
// Lifecycle and failure cases here; the per-lesson walks follow at the end of the file.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { ORIGINS, compose } from "../stack/helpers.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";

const LESSON = "/v/path-traversal?step=2";

async function projector(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem("owasptop10.projector", "1"));
}

async function openGuide(page: Page, path = LESSON): Promise<void> {
  await page.goto(path);
  await expect(page.locator("html")).toHaveAttribute("data-lesson-bar", "split");
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("#guide")).toBeVisible();
}

const next = (page: Page) => page.locator("button[data-guide-next]");
const stateOf = (page: Page) => page.locator("li[data-guide-step]:not([hidden]) [data-guide-state]");
/** Next, then wait until the step has finished (Done or a failure text). */
async function step(page: Page): Promise<void> {
  await next(page).click();
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("the button shows only in projector mode on the Demo step", async ({ page }) => {
  await page.goto(LESSON);
  await expect(page.locator("[data-guide-start]")).toBeHidden();
  await projector(page);
  await page.goto("/v/path-traversal?step=1");
  await expect(page.locator("[data-guide-start]")).toHaveCount(0);
  await page.goto(LESSON);
  await expect(page.getByRole("button", { name: "Guided presentation" })).toBeVisible();
});

test("open, Exit and Escape: the deck comes back with every figure in its place", async ({ page }) => {
  await projector(page);
  await page.goto(LESSON);
  const before = await page.locator("[data-deck] figure.cmd").evaluateAll((fs) => fs.map((f) => f.textContent));
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(next(page)).toBeFocused();
  await expect(page.locator("[data-guide-start]")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("[data-deck]")).toBeHidden();
  await step(page);
  await expect(page.locator("li[data-guide-step]:not([hidden]) figure.cmd")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator("#guide")).toBeHidden();
  await expect(page.locator("[data-deck]")).toBeVisible();
  expect(await page.locator("[data-deck] figure.cmd").evaluateAll((fs) => fs.map((f) => f.textContent))).toEqual(before);
  await expect(page.locator("[data-guide-home]")).toHaveCount(0);
  await expect(page.locator("[data-guide-pointer]")).toBeHidden();
  await expect(page.locator("[data-guide-start]")).toBeFocused();
  // Exit does the same; the deck's own buttons still work afterwards.
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await page.locator("button[data-guide-exit]").click();
  await expect(page.locator("[data-deck]")).toBeVisible();
  await page.locator("[data-deck] figure.cmd button[data-open-victim]").first().click();
  await expect(page.locator("[data-victim-address]")).toHaveText(/doc=travel-policy\.txt$/);
});

test("P closes the guide", async ({ page }) => {
  await projector(page);
  await openGuide(page);
  await page.keyboard.press("p");
  await expect(page.locator("#guide")).toBeHidden();
  await expect(page.locator("[data-deck]")).toBeVisible();
  await expect(page.locator("[data-guide-home]")).toHaveCount(0);
});

test("a failed Send: the step says why, isn't done, and Next tries again", async ({ page }) => {
  await projector(page);
  await openGuide(page);
  await step(page);
  await step(page);
  await page.route("**/api/terminal/send", (r) => r.fulfill({ status: 502, body: "{}" }));
  await step(page);
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 3 of 7");
  await expect(stateOf(page)).toHaveText(/^Not sent/);
  await page.unrouteAll();
  await step(page);
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 3 of 7");
  await expect(stateOf(page)).toHaveText("Done");
});

test("Run while the victim bot is busy (409): the step says so and stays not done", async ({ page }) => {
  await projector(page);
  await page.route("**/api/victim/run", (r) => r.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "busy" }) }));
  await openGuide(page, "/v/csrf-get?step=2");
  // Step 6 is the first victim-bot: walk to it.
  for (let i = 0; i < 6; i++) await step(page);
  await expect(page.locator("li[data-guide-step]:not([hidden])")).toHaveAttribute("data-where", "victim-bot");
  await expect(stateOf(page)).not.toHaveText("Done");
  await expect(stateOf(page)).toHaveText(/busy|another/i);
});

const FILLS: [string, string, string][] = [
  ["/v/sqli-auth-bypass?step=2", "customer", "admin' -- -"],
  ["/v/idor-invoice-id?step=2", "customer", "anna.berg"],
  ["/v/session-fixation?step=2", "staff", "henrik.dahl"],
];

for (const [path, field, value] of FILLS) {
  test(`a victim step types into the real page: ${path}`, async ({ page }) => {
    test.setTimeout(240_000);
    // A session left signed in by an earlier test would skip the sign-in page.
    await resetTarget(new URL(path, "http://x").pathname.split("/")[2]!);
    await projector(page);
    await openGuide(page, path);
    // Walk to the first victim step.
    for (let i = 0; i < 10; i++) {
      await step(page);
      if ((await page.locator("li[data-guide-step]:not([hidden])").getAttribute("data-where")) === "victim") break;
    }
    await expect(stateOf(page)).toHaveText("Done");
    await expect(page.frameLocator("iframe[data-victim]").locator(`[name="${field}"]`)).toHaveValue(value);
  });
}

test("a fill the page refuses shows the presenter's sentence and the step stays not done", async ({ page }) => {
  await projector(page);
  await openGuide(page, "/v/idor-invoice-id?step=2");
  // The frame shows a page without the sign-in's fields.
  await page.locator("iframe[data-victim]").evaluate((f, src) => ((f as HTMLIFrameElement).src = src), `${ORIGINS.portal}/v/idor-invoice-id/vulnerable/reset`);
  await expect(page.locator("[data-victim-address]")).toHaveText(/\/reset$/);
  await step(page);
  await expect(stateOf(page)).toHaveText("Not typed: that page has no such field.");
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true");
});

test("with reduced motion the pointer jumps and the action still happens", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await projector(page);
  await openGuide(page);
  await step(page);
  await expect(page.locator("[data-guide-pointer]")).toBeVisible();
  expect(await page.locator("[data-guide-pointer]").evaluate((el) => getComputedStyle(el).transitionDuration)).toBe("0s");
  await expect(page.locator("[data-victim-address]")).toHaveText(/doc=travel-policy\.txt$/);
});

test("the live region announces each step, and arrows step while the guide is open", async ({ page }) => {
  await projector(page);
  await openGuide(page);
  const live = page.locator("[data-guide-live]");
  await expect(page.locator("#guide [data-guide-live]")).toHaveCount(0); // outside the section Exit hides
  await step(page);
  // The outcome is announced, not only shown on the card.
  await expect(live).toHaveText("Step 1: Done");
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("[data-guide-intro]")).toBeVisible();
  await expect(page).toHaveURL(/step=2/);
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 1 of 7");
  await expect(live).toHaveText("Step 1 of 7. Vulnerable. First the page as staff use it. Open the travel policy:");
  await expect(stateOf(page)).toHaveText("Done");
  await page.route("**/api/terminal/send", (r) => r.fulfill({ status: 502, body: "{}" }));
  await step(page);
  await step(page);
  await expect(live).toHaveText(/^Step 3: Not sent/);
  await page.locator("button[data-guide-exit]").click();
  await expect(live).toHaveText("Guided presentation closed");
});

// ---- a session that ends mid-step stops: no further action, no figure moved, nothing recorded -----

/** Holds the next Send until release() is called; resolves `caught` when the presenter sent it. */
async function holdSend(page: Page): Promise<{ caught: Promise<void>; release: () => void; count: () => number }> {
  let n = 0;
  let caught!: () => void;
  const seen = new Promise<void>((r) => (caught = r));
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route("**/api/terminal/send", async (r) => {
    n += 1;
    caught();
    await gate;
    // Answered here: the terminal never runs it, so only steps after it could reach the target.
    await r.fulfill({ status: 204, body: "" });
  });
  return { caught: seen, release, count: () => n };
}

async function expectClosedClean(page: Page, before: (string | null)[]): Promise<void> {
  await expect(page.locator("#guide")).toBeHidden();
  expect(await page.locator("[data-deck] figure.cmd code").evaluateAll((fs) => fs.map((f) => f.textContent))).toEqual(before);
  await expect(page.locator("[data-guide-home]")).toHaveCount(0);
  await expect(page.locator("[data-guide-pointer]")).toBeHidden();
}

async function expectReopensClean(page: Page, total: number): Promise<void> {
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("[data-guide-intro]")).toBeVisible();
  await expect(page.locator("[data-guide-count]")).toHaveText(`Step 0 of ${total}`);
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true");
  expect(await page.locator("[data-guide-state]").evaluateAll((ls) => ls.map((l) => l.textContent))).toEqual(Array.from({ length: total }, () => ""));
}

test("Exit in the middle of a Send: the deck is whole, no pointer, nothing further, and a reopen starts clean", async ({ page }) => {
  await projector(page);
  await page.goto(LESSON);
  const before = await page.locator("[data-deck] figure.cmd code").evaluateAll((fs) => fs.map((f) => f.textContent));
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await step(page);
  await step(page);
  const address = await page.locator("[data-victim-address]").textContent();
  const send = await holdSend(page);
  await next(page).click();
  await send.caught;
  await page.locator("button[data-guide-exit]").click();
  send.release();
  await page.waitForTimeout(2500);
  await expectClosedClean(page, before);
  expect(send.count()).toBe(1);
  await expect(page.locator("[data-victim-address]")).toHaveText(address!);
  await expectReopensClean(page, 7);
  // The old run's end isn't recorded in the new session either.
  await page.waitForTimeout(500);
  await expect(page.locator("[data-guide-intro]")).toBeVisible();
});

test("Escape in the middle of typing: the page stops typing and never submits, so nothing reaches the shop", async ({ page }) => {
  await projector(page);
  await page.goto("/v/xss-cookie-theft?step=2");
  await expect(page.locator("html")).toHaveAttribute("data-lesson-bar", "split");
  const before = await page.locator("[data-deck] figure.cmd code").evaluateAll((fs) => fs.map((f) => f.textContent));
  const rows = await page.locator("ol[data-trace] li").count();
  const message = page.frameLocator("iframe[data-victim]").locator('[name="message"]');
  const full = (await page.locator("[data-deck] figure.cmd code").first().textContent())!.replace(/\n+$/, "");
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await next(page).click();
  // Typing a long payload takes 2.5 s: stop halfway.
  await expect.poll(async () => (await message.inputValue()).length, { timeout: 10_000, intervals: [50] }).toBeGreaterThan(5);
  await page.keyboard.press("Escape");
  const typed = (await message.inputValue()).length;
  expect(typed).toBeLessThan(full.length);
  await page.waitForTimeout(3500);
  await expectClosedClean(page, before);
  expect((await message.inputValue()).length, "no further keys").toBeLessThanOrEqual(typed + 2);
  await expect(page.frameLocator("iframe[data-victim]").locator("body")).not.toContainText(/Thanks, we have your message/);
  await expect(page.locator("ol[data-trace] li")).toHaveCount(rows);
  await expectReopensClean(page, await page.locator("li[data-guide-step]").count());
});

test("Exit in the middle of a replay: the replay stops there and no later step runs", async ({ page }) => {
  test.setTimeout(300_000);
  await resetTarget("path-traversal");
  await projector(page);
  await page.goto(LESSON);
  const before = await page.locator("[data-deck] figure.cmd code").evaluateAll((fs) => fs.map((f) => f.textContent));
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await page.route("**/api/terminal/send", (r) => r.fulfill({ status: 204, body: "" }));
  for (let i = 0; i < 5; i++) await step(page);
  await page.unrouteAll();
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 5 of 7");
  // The replay runs steps 1 to 4; step 3 is the Send: exit while it is held.
  const send = await holdSend(page);
  await page.locator("button[data-guide-replay]").click();
  await page.locator("[data-reset-yes]").click();
  await send.caught;
  await page.keyboard.press("Escape");
  send.release();
  await page.waitForTimeout(3000);
  await expectClosedClean(page, before);
  // Step 4 (the salaries link) never ran: the frame stays on step 2's link.
  await expect(page.locator("[data-victim-address]")).toHaveText(/\/vulnerable\/hr\/policies\?doc=\.\.\/\.\.\/\.\.\/\.\.\/etc\/passwd$/);
  expect(send.count()).toBe(1);
  await expectReopensClean(page, 7);
});

test("after a step, focus returns to Next only if it was on Next or nowhere", async ({ page }) => {
  await projector(page);
  await openGuide(page);
  await step(page);
  await expect(next(page)).toBeFocused();
  await step(page);
  const send = await holdSend(page);
  await next(page).click();
  await send.caught;
  await page.locator("ol[data-trace]").focus();
  send.release();
  await expect(stateOf(page)).toHaveText("Done");
  await expect(page.locator("ol[data-trace]")).toBeFocused();
});

test("a page that never says where it is fails the step: the page didn't load", async ({ page }) => {
  await projector(page);
  // The page in the Victim pane loads without frame.js: it never reports, and nothing can type into it.
  await page.route("**/static/frame.js", (r) => r.fulfill({ status: 404, body: "" }));
  await openGuide(page, "/v/idor-invoice-id?step=2");
  await next(page).click();
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
  await expect(stateOf(page)).toHaveText("Not done: the page in the Victim pane didn't load.");
});

test("the button says why when the guide can't open", async ({ page }) => {
  await projector(page);
  await page.goto(LESSON);
  await expect(page.locator("html")).toHaveAttribute("data-lesson-bar", "split");
  await page.locator("[data-deck] figure.cmd").last().evaluate((f) => f.remove());
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("#guide")).toBeHidden();
  await expect(page.locator("[data-guide-start-status]")).toHaveText(/can't start: the page's commands don't match its steps/);
});

test("Reset and replay while a reset already runs says so and queues nothing", async ({ page }) => {
  await projector(page);
  await openGuide(page);
  await step(page);
  // A reset from the panel's own Reset button, held open at the presenter.
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route("**/api/reset", async (r) => {
    await gate;
    await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ restarted: [] }) });
  });
  await page.locator("[data-reset]").click();
  await page.locator("[data-reset-yes]").click();
  await page.locator("button[data-guide-replay]").click();
  await expect(stateOf(page)).toHaveText("Already resetting. Press Reset and replay again when it has finished.");
  await expect(page.locator("[data-reset-confirm]")).toBeHidden();
  release();
  await expect(page.locator("[data-reset-status]")).toHaveText(/Reset done/);
  // The reset's end started no replay: the view stays on step 1, now to do again.
  await page.waitForTimeout(1000);
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 1 of 7");
  await expect(stateOf(page)).toHaveText("");
});

test("Back undoes nothing: Next onto a done step shows it without running it again", async ({ page }) => {
  await projector(page);
  await openGuide(page);
  await step(page);
  await step(page);
  const sends: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/terminal/send")) sends.push(r.method());
  });
  await step(page); // the curl
  await expect(stateOf(page)).toHaveText("Done");
  await page.locator("button[data-guide-back]").click();
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 2 of 7");
  await next(page).click();
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 3 of 7");
  await expect(stateOf(page)).toHaveText("Done");
  await page.waitForTimeout(500);
  expect(sends).toEqual(["POST"]);
});

test("a hand-picked mode is switched back before a step of another section", async ({ page }) => {
  await projector(page);
  await openGuide(page);
  await step(page); // a Vulnerable link
  await page.locator('[data-switch] a[data-mode="fixed"]').click();
  await expect(page.locator(".victim-panel")).toHaveAttribute("data-current-mode", "fixed");
  await step(page); // the next Vulnerable link: the guide switches back first
  await expect(page.locator('[data-switch] a[data-mode="vulnerable"]')).toHaveAttribute("aria-current", "true");
  await expect(page.locator("[data-victim-address]")).toHaveText(/\/vulnerable\/hr\/policies\?doc=\.\.\/\.\.\/\.\.\/\.\.\/etc\/passwd$/);
});

// ---- one lesson per category, walked at both stage sizes ------------------------------------------

const pane = async () => (await compose("exec", "-T", "attacker", "tmux", "capture-pane", "-p", "-J", "-S", "-200", "-t", "=attack:")).stdout;
const clearLine = () => compose("exec", "-T", "attacker", "tmux", "send-keys", "-t", "=attack:", "C-u");
/** How often the terminal shows a command (its first 60 characters). */
const shown = async (command: string) => (await pane()).split(command.slice(0, 60)).length - 1;

interface Proof {
  /** Reset the lesson's target before this step (the lesson says to: a bot run needs a fresh session). */
  resetFirst?: true;
  address?: RegExp;
  frame?: RegExp;
  terminal?: true;
}

const WALKS: { category: string; lesson: string; steps: Proof[] }[] = [
  { category: "A01", lesson: "path-traversal", steps: [{ address: /doc=travel-policy\.txt$/ }, { frame: /root:x:0:0/ }, { terminal: true }] },
  { category: "A03", lesson: "sqli-auth-bypass", steps: [{}, { frame: /Welcome back, admin/, address: /\/admin$/ }, { terminal: true }, { terminal: true }] },
  { category: "A07", lesson: "session-fixation", steps: [{ address: /\/sso\/login/ }, {}, { frame: /henrik\.dahl/ }, { resetFirst: true }, { terminal: true }] },
  { category: "A10", lesson: "ssrf-redirect", steps: [{}, {}, { frame: /DEMO-ACCESS-KEY-NOT-REAL/ }, { terminal: true }, { terminal: true }] },
];

/** The pointer's centre (from its translate). */
async function pointerAt(page: Page): Promise<{ x: number; y: number }> {
  return page.locator("[data-guide-pointer]").evaluate((el) => {
    const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
    return { x: m.m41, y: m.m42 };
  });
}

type Box = { x: number; y: number; width: number; height: number };

/** Where the step's last pointer move goes, on the page. */
async function lastSpot(page: Page, where: string, submits: boolean, field: string | null): Promise<Box> {
  const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!;
  if (where === "attacker-terminal") return box(".terminal-frame");
  if (where === "victim-link" || where === "attacker-web") return box(".victim-address");
  if (where === "victim-bot") return box("li[data-guide-step]:not([hidden]) [data-run-status]");
  // A victim step ends on the field it typed into, or on the form's button when it submits: both are
  // inside the Victim frame (after a submit the frame already shows the next page).
  if (submits || field === null) return box("iframe[data-victim]");
  return (await page.frameLocator("iframe[data-victim]").locator(`[name="${field}"]`).first().boundingBox())!;
}

const inside = (p: { x: number; y: number }, r: Box) => p.x >= r.x - 2 && p.x <= r.x + r.width + 2 && p.y >= r.y - 2 && p.y <= r.y + r.height + 2;

/** Resets a lesson's target, waiting out a reset that is still running (409) and a slow restart. */
async function resetTarget(lesson: string): Promise<void> {
  const until = Date.now() + 170_000;
  for (;;) {
    let status = 0;
    try {
      const res = await fetch(`${ORIGINS.presenter}/api/reset`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGINS.presenter },
        body: JSON.stringify({ scope: { kind: "variant", id: lesson } }),
        signal: AbortSignal.timeout(150_000),
      });
      status = res.status;
    } catch {
      status = 0;
    }
    if (status === 200) return;
    expect(Date.now() < until && (status === 409 || status === 504 || status === 0), `reset ${lesson}: ${status}`).toBe(true);
    await new Promise((r) => setTimeout(r, 3000));
  }
}

for (const [w, h] of [[1280, 800], [1920, 950]] as const) {
  for (const walk of WALKS) {
    test(`guided walk at ${w}×${h}: ${walk.category} ${walk.lesson}`, async ({ page }) => {
      test.setTimeout(400_000);
      await page.setViewportSize({ width: w, height: h });
      await resetTarget(walk.lesson);
      await clearLine();
      await projector(page);
      await page.goto(`/v/${walk.lesson}?step=2`);
      await expect(page.locator("html")).toHaveAttribute("data-lesson-bar", "split");
      const panelBefore = await page.locator(".victim-panel").boundingBox();
      await page.getByRole("button", { name: "Guided presentation" }).click();
      const total = await page.locator("li[data-guide-step]").count();
      let lastCommand = "";
      for (const [i, proof] of walk.steps.entries()) {
        if (proof.resetFirst) await resetTarget(walk.lesson);
        await step(page);
        const li = page.locator("li[data-guide-step]:not([hidden])");
        await expect(page.locator("[data-guide-count]")).toHaveText(`Step ${i + 1} of ${total}`);
        await expect(stateOf(page), `step ${i + 1}`).toHaveText("Done");
        const where = (await li.getAttribute("data-where"))!;
        if (proof.address) await expect(page.locator("[data-victim-address]")).toHaveText(proof.address, { timeout: 10_000 });
        if (proof.frame) await expect(page.frameLocator("iframe[data-victim]").locator("body")).toContainText(proof.frame, { timeout: 10_000 });
        if (proof.terminal) {
          lastCommand = (await li.locator("figure.cmd code").textContent()) ?? "";
          await expect.poll(() => shown(lastCommand), { timeout: 10_000 }).toBe(1);
          await clearLine();
        }
        // The pointer ends on the control the step used.
        const spot = await lastSpot(page, where, (await li.getAttribute("data-submit")) !== null, await li.getAttribute("data-field"));
        await expect.poll(async () => inside(await pointerAt(page), spot), { timeout: 3_000, message: `pointer on step ${i + 1}'s control` }).toBe(true);
        // Geometry: nothing scrolls, the right column is where it was, the card fits, Next is in view.
        const g = await page.evaluate(() => {
          const se = document.scrollingElement!;
          const guide = document.querySelector<HTMLElement>("#guide")!;
          const left = document.querySelector<HTMLElement>("[data-lesson-scroll]")!;
          return { page: se.scrollHeight - se.clientHeight, guide: guide.scrollHeight, left: left.clientHeight };
        });
        expect(g.page).toBeLessThanOrEqual(0);
        expect(g.guide, "the guide card fits the left column").toBeLessThanOrEqual(g.left);
        expect(await page.locator(".victim-panel").boundingBox()).toEqual(panelBefore);
        await expect(next(page)).toBeInViewport();
      }
      // Back once: the previous step and its caption; a further Next shows the done step without a second run.
      const caption = await page.locator("li[data-guide-step]:not([hidden]) .guide-caption").textContent();
      await page.locator("button[data-guide-back]").click();
      await expect(page.locator("[data-guide-count]")).toHaveText(`Step ${walk.steps.length - 1} of ${total}`);
      expect(await page.locator("li[data-guide-step]:not([hidden]) .guide-caption").textContent()).not.toBe(caption);
      await next(page).click();
      await expect(stateOf(page)).toHaveText("Done");
      if (lastCommand !== "") {
        await page.waitForTimeout(800);
        expect(await shown(lastCommand), "no second Send").toBe(0);
      }
    });
  }
}

test("Reset and replay to here: path-traversal replays step 1 and lands on step 2, not run", async ({ page }) => {
  test.setTimeout(300_000);
  await resetTarget("path-traversal"); // no reset still running from an earlier test
  await clearLine();
  await projector(page);
  await openGuide(page);
  for (let i = 0; i < 3; i++) await step(page);
  await page.locator("button[data-guide-back]").click();
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 2 of 7");
  await page.locator("button[data-guide-replay]").click();
  await page.locator("[data-reset-yes]").click();
  await expect(page.locator("[data-victim-address]")).toHaveText(/doc=travel-policy\.txt$/, { timeout: 90_000 });
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 2 of 7", { timeout: 30_000 });
  await expect(stateOf(page)).toHaveText("");
  await clearLine();
});

test("Reset and replay to here: sqli-auth-bypass types and submits the sign-in again by itself", async ({ page }) => {
  test.setTimeout(300_000);
  await resetTarget("sqli-auth-bypass");
  await clearLine();
  await projector(page);
  await openGuide(page, "/v/sqli-auth-bypass?step=2");
  for (let i = 0; i < 3; i++) await step(page);
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 3 of 6");
  await page.locator("button[data-guide-replay]").click();
  await page.locator("[data-reset-yes]").click();
  // The reset clears the trace strip; the replayed sign-in puts its query back.
  await expect(page.locator("ol[data-trace] li")).toHaveCount(0, { timeout: 90_000 });
  // The replay ends on step 3, not run, after typing and submitting steps 1 and 2 again by itself.
  await expect.poll(async () => `${await page.locator("[data-guide-count]").textContent()}|${await stateOf(page).textContent()}`, { timeout: 90_000 }).toBe("Step 3 of 6|");
  await expect(page.locator("ol[data-trace] li").first()).toBeVisible();
  await expect(page.frameLocator("iframe[data-victim]").locator("body")).toContainText("Welcome back, admin");
  await clearLine();
});

// ---- every lesson's guide fits sideways at both stage sizes ----------------------------------------

const GUIDED = (await loadCatalog(new URL("../../content", import.meta.url).pathname, { collector: new URL(ORIGINS.collector).host })).flatMap((c) => c.variants).filter((v) => v.guide.length > 0);

for (const [w, h] of [[1280, 800], [1920, 950]] as const) {
  test(`at ${w}×${h} no lesson's guide card or page scrolls sideways, whichever step it shows`, async ({ page }) => {
    test.setTimeout(300_000);
    await page.setViewportSize({ width: w, height: h });
    await projector(page);
    const wide: string[] = [];
    for (const v of GUIDED) {
      await page.goto(`/v/${v.meta.id}?step=2`);
      await expect(page.locator("html")).toHaveAttribute("data-lesson-bar", "split");
      await page.getByRole("button", { name: "Guided presentation" }).click();
      await expect(page.locator("#guide")).toBeVisible();
      // Each step card as the guide shows it: the item visible, its figure in its slot (one at a time).
      for (let i = -1; i < v.guide.length; i++) {
        const g = await page.evaluate((i) => {
          const items = [...document.querySelectorAll<HTMLElement>("li[data-guide-step]")];
          if (i === -1) document.querySelectorAll<HTMLElement>("[data-deck] figure.cmd").forEach((f, j) => (f.dataset["guideTest"] = String(j)));
          items.forEach((li, j) => (li.hidden = j !== i));
          const slot = items[i]?.querySelector("[data-guide-slot]");
          const fig = document.querySelector<HTMLElement>(`figure.cmd[data-guide-test="${i}"]`);
          if (slot && fig) slot.append(fig);
          const guide = document.querySelector<HTMLElement>("#guide")!;
          const se = document.scrollingElement!;
          return { guide: guide.scrollWidth - guide.clientWidth, page: se.scrollWidth - se.clientWidth };
        }, i);
        if (g.guide > 0 || g.page > 0) wide.push(`${v.meta.id} step ${i + 1}: guide +${g.guide}px, page +${g.page}px`);
      }
    }
    expect(wide).toEqual([]);
  });
}
