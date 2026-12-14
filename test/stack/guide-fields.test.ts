// Smoke test for the guided presentation's typing: for every lesson, walk its Demo the way the guide
// moves the Victim pane (mode switches, crafted links, attacker pages, the sign-ins and forms it
// submits) and, at every victim step, ask the page in the frame to type the step's text into the
// step's field with nordvik:fill and no submit. The page must answer nordvik:filled, never no-field:
// a lesson whose victim step names a field its page at that moment doesn't have fails here.
//
// A victim-mail step opens the mailbox's sign-in in the frame, so the mailbox password after it types there.
// Victim-bot steps and most attacker-terminal steps are not run (they don't move the Victim pane). The
// exception is a terminal fence that stashes a value with use-cookie.py: the collector's
// phish/use-cookie-<variant> page it feeds is where the next attacker-web step lands, and without a
// fresh stash for that variant and mode it is a plain-text 404 with no frame.js (the stash lives in the
// collector's memory for 10 minutes and is gone after an attacker restart). Each lesson gets a fresh
// browser context, so no session of an earlier run skips a sign-in page.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import type { Browser, Page } from "playwright";
import { splitAddress } from "../../presenter/client/address-typing.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import type { Variant } from "../../presenter/src/content/parse.ts";
import { ORIGINS, clearIntranetTmp, inAttacker, requireServices, resetA01Portal, resetA02Portal, resetA02Shop, resetA04Portal, resetA04Shop, resetA07Portal, resetA09Intranet, resetA10, resetReviewSummary, resetTransferShop, restoreShopUsers } from "./helpers.ts";

const CONTENT = new URL("../../content", import.meta.url).pathname;
const VARS = { collector: new URL(ORIGINS.collector).host };

let browser: Browser;
before(async () => {
  // session-fixation's walk has the collector toss the attacker's fixed NORDVIK_SSO id and then signs
  // Henrik in with it (Vulnerable keeps the id), so a run leaves that id signed in until the intranet's
  // session store is cleared, and the next walk's sso/login redirects past the form: start clean.
  await clearIntranetTmp();
  browser = await chromium.launch({ args: ["--disable-dev-shm-usage"] });
});
after(async () => {
  await browser.close();
  // The walk types into every lesson's forms (A07's MFA, reset and remember-me among them): leave no rows behind.
  await resetA01Portal();
  await resetA07Portal();
  await resetA10();
  await resetA02Shop();
  await resetA02Portal();
  // A04: the walk places orders, applies coupons, buys and refunds on the Club, and tries sign-ins on the reset lesson.
  await resetA04Shop();
  await resetA04Portal();
  // A09: logs-deleted-after-rce's walk runs IT's Network check, `rm -f` of the scope's log included: clearIntranetTmp
  // and the log store emptied.
  await resetA09Intranet();
  // A10:2025 (P-F13): transfer-without-rollback's walk moves store credit in every mode.
  await resetTransferShop();
  // LLM01:2025: review-summary-injection's walk posts Anna's review (and has the summary written) in every mode.
  await resetReviewSummary();
  // sqli-second-order's walk signs up hostile names and changes the admin's password (the lesson's
  // Change password step): put the shop's users back as seeded.
  await restoreShopUsers();
});

/** Posts nordvik:fill to the Victim frame (from the presenter's window, its parent) and returns the answer. */
async function fill(page: Page, field: string, value: string, submit?: string): Promise<string> {
  return page.evaluate(
    ({ field, value, submit, n }) =>
      new Promise<string>((resolve) => {
        const frame = document.querySelector<HTMLIFrameElement>("iframe[data-victim]");
        const target = frame?.contentWindow;
        if (!target) return resolve("no-frame");
        const id = `smoke-${n}`;
        const end = (answer: string) => {
          window.removeEventListener("message", on);
          clearTimeout(timer);
          resolve(answer);
        };
        const on = (e: MessageEvent) => {
          const d = e.data as { type?: string; id?: string; reason?: string } | null;
          if (e.source !== target || d?.id !== id) return;
          if (d.type === "nordvik:filled") end("filled");
          else if (d.type === "nordvik:fill-refused") end(d.reason ?? "refused");
        };
        const timer = window.setTimeout(() => end("no-answer"), 4000);
        window.addEventListener("message", on);
        target.postMessage({ type: "nordvik:fill", id, field, value, delays: Array.from(value, () => 0), ...(submit !== undefined ? { submit } : {}) }, "*");
      }),
    { field, value, submit, n: Math.floor(Math.random() * 1e9) },
  );
}

/** Runs `act` and waits until the Victim frame has loaded the page it navigated to. */
async function navigates(page: Page, act: () => Promise<unknown>): Promise<void> {
  const nav = page.waitForEvent("framenavigated", { predicate: (f) => f.parentFrame() === page.mainFrame(), timeout: 15_000 });
  await act();
  const frame = await nav;
  await frame.waitForLoadState("load", { timeout: 15_000 });
}

/** The first answer that isn't no-answer (frame.js may still be loading), at most a few tries. */
async function fillWhenReady(page: Page, field: string, value: string, submit?: string): Promise<string> {
  let answer = "no-answer";
  for (let i = 0; i < 4 && answer === "no-answer"; i++) answer = await fill(page, field, value, submit);
  return answer;
}

async function walk(v: Variant): Promise<string[]> {
  const problems: string[] = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  try {
    let mode = "";
    for (const s of v.guide) {
      const at = `${v.meta.id} step ${s.n} (${s.mode}, ${s.where})`;
      if (s.mode !== mode) {
        mode = s.mode;
        await navigates(page, () => page.goto(`${ORIGINS.presenter}/v/${v.meta.id}?step=2&mode=${mode}`));
      }
      // A victim-mail step opens the customer's Fjordpost sign-in (its own Open in Victim), as a victim-link does.
      if (s.where === "victim-link" || s.where === "victim-mail" || s.where === "attacker-web") {
        const button = page.locator("article[data-deck] figure.cmd").nth(s.figure).locator(s.where === "attacker-web" ? "button[data-open-attacker]" : "button[data-open-victim]");
        await navigates(page, () => button.click()).catch(() => problems.push(`${at}: the link didn't load`));
        // The stage types this URL into the address bar before it opens it: it must split into an origin and a path.
        const opened = (await page.locator("iframe[data-victim]").getAttribute("src")) ?? "";
        if (splitAddress(opened) === null) problems.push(`${at}: the stage can't type ${JSON.stringify(opened)} into the address bar`);
        continue;
      }
      if (s.where === "attacker-terminal" && s.text.includes("/opt/tools/use-cookie.py")) {
        // Run as the lesson's Send would; a fence that has nothing to stash here (its capture or loot
        // comes from steps the walk doesn't run) leaves the stash as it was, and its own stack test covers it.
        await inAttacker([s.text]);
        continue;
      }
      if (s.where !== "victim") continue;
      const typed = await fillWhenReady(page, s.field!, s.text);
      if (typed !== "filled") {
        const shown = await (await page.locator("iframe[data-victim]").elementHandle())?.contentFrame();
        problems.push(`${at}: ${s.field} answered ${typed} (the Victim pane shows ${shown?.url() ?? "no page"})`);
        continue;
      }
      if (s.submit !== undefined) {
        let submitted = "";
        await navigates(page, async () => (submitted = await fill(page, s.field!, s.text, s.submit))).catch(() => undefined);
        if (submitted !== "filled") problems.push(`${at}: submit ${s.submit} answered ${submitted}`);
      }
    }
  } finally {
    await context.close();
  }
  return problems;
}

test("every victim step of every lesson types into a field its page has at that moment", { timeout: 1_800_000 }, async () => {
  const variants = (await loadCatalog(CONTENT, VARS)).flatMap((c) => c.variants).filter((v) => v.guide.some((s) => s.where === "victim"));
  assert.ok(variants.length >= 40);
  // A09's only lesson with victim steps (the Network check's host field) is walked too.
  assert.ok(variants.some((v) => v.meta.id === "logs-deleted-after-rce"));
  // A lesson that needs a profiled service (A08's) shows the not-running pane instead of the Victim frame: fail at once
  // with the start command, as the lesson's own stack test does, not with a frame that never appears.
  // GUIDE_FIELDS_ONLY=<lesson id or category> narrows the walk to one lesson or category (as HIGHLIGHT_ONLY does).
  const only = process.env["GUIDE_FIELDS_ONLY"];
  const walked = only ? variants.filter((v) => v.meta.id === only || v.meta.category === only) : variants;
  if (only) assert.ok(walked.length > 0, `GUIDE_FIELDS_ONLY=${only} matches no lesson with victim steps`);
  await requireServices([...new Set(walked.flatMap((v) => v.meta.needs ?? []))]);
  const problems: string[] = [];
  for (const v of walked) problems.push(...(await walk(v)));
  assert.deepEqual(problems, []);
});

// A mailbox step and the password step after it, twice in one browser without a Reset: the second
// victim-mail step must open the sign-in form again (not the inbox it is already signed in to), or its
// password step has no field to type into.
test("each lesson's mailbox steps run twice in a row without a Reset", { timeout: 300_000 }, async () => {
  const variants = (await loadCatalog(CONTENT, VARS)).flatMap((c) => c.variants).filter((v) => v.guide.some((s) => s.where === "victim-mail"));
  assert.ok(variants.length >= 3);
  const problems: string[] = [];
  for (const v of variants) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    try {
      for (const [i, mail] of v.guide.entries()) {
        const password = v.guide[i + 1];
        if (mail.where !== "victim-mail" || password?.where !== "victim") continue;
        for (const round of [1, 2]) {
          const at = `${v.meta.id} step ${mail.n}, round ${round}`;
          await navigates(page, () => page.goto(`${ORIGINS.presenter}/v/${v.meta.id}?step=2&mode=${mail.mode}`));
          const button = page.locator("article[data-deck] figure.cmd").nth(mail.figure).locator("button[data-open-victim]");
          await navigates(page, () => button.click()).catch(() => problems.push(`${at}: the mailbox didn't load`));
          const typed = await fillWhenReady(page, password.field!, password.text);
          if (typed !== "filled") {
            problems.push(`${at}: ${password.field} answered ${typed}`);
            continue;
          }
          // Sign in, as the step's submit does, so the next round finds the mailbox signed in.
          let submitted = "";
          await navigates(page, async () => (submitted = await fill(page, password.field!, password.text, password.submit ?? "default"))).catch(() => undefined);
          if (submitted !== "filled") problems.push(`${at}: the sign-in answered ${submitted}`);
        }
      }
    } finally {
      await context.close();
    }
  }
  assert.deepEqual(problems, []);
});
