// The highlight walk (R14): for every lesson with a guide-<n>-highlight, play its attack on the real stage, the way a
// presenter does, and check that every step ended Done and that every highlight was found on the page or the screen
// the step left. It is the only check that a key names text that really shows (within one text node, visible, and for
// the terminal, printed by the step's own command).
//
// Each lesson: a fresh Chromium context at 1280×900 with reduced motion (the stage's fast pace), the lesson's Demo
// step, its own Reset (and the confirmation), G to open the stage, → for each attack step (waiting for it to end),
// then → through the closing slides to the last one. HIGHLIGHT_ONLY=<category> (A01, …) or <lesson id> narrows the walk to one
// category or one lesson, for the content tasks; unset, it walks every lesson (about an hour).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import type { Browser, Page } from "playwright";
import { attackSteps } from "../../presenter/src/content/guide.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import type { Variant } from "../../presenter/src/content/parse.ts";
import { ORIGINS, compose, requireServices } from "./helpers.ts";

const CONTENT = new URL("../../content", import.meta.url).pathname;
const VARS = { collector: new URL(ORIGINS.collector).host };
const ONLY = process.env["HIGHLIGHT_ONLY"];
/** The longest a step may run: a payload typed at the stage's pace, a terminal command, a victim-bot run. */
const STEP_MS = 150_000;
/** A lesson's Reset restarts its target and the services it resets with. */
const RESET_MS = 180_000;

let browser: Browser;
before(async () => {
  browser = await chromium.launch({ args: ["--disable-dev-shm-usage"] });
});
after(async () => {
  await browser.close();
});

const lessonsWithHighlights = async (): Promise<Variant[]> =>
  (await loadCatalog(CONTENT, VARS))
    .flatMap((c) => c.variants)
    .filter((v) => (ONLY === undefined || ONLY === "" || v.meta.category === ONLY || v.meta.id === ONLY) && attackSteps(v).some((s) => s.highlight !== undefined));

/** The page the Victim frame shows now. */
async function victimUrl(page: Page): Promise<string> {
  const frame = await (await page.locator("iframe[data-victim]").elementHandle())?.contentFrame();
  return frame?.url() ?? "no page";
}

/** The attacker terminal's last three non-empty lines, as one string. */
async function terminalTail(): Promise<string> {
  const { stdout } = await compose("exec", "-T", "attacker", "tmux", "capture-pane", "-p", "-J", "-t", "=attack:");
  return stdout.split("\n").map((l) => l.trimEnd()).filter((l) => l !== "").slice(-3).join(" ⏎ ");
}

/** Where the step's view stood, for a problem's text. */
async function seen(page: Page, where: string): Promise<string> {
  return where === "attacker-terminal" ? `terminal's last lines: ${await terminalTail()}` : `Victim shows ${await victimUrl(page)}`;
}

/** The lesson's own Reset on its Demo step: the button, the confirmation, then "Reset done". */
async function resetLesson(page: Page): Promise<string | null> {
  const status = page.locator("[data-reset-status]");
  const until = Date.now() + RESET_MS;
  for (;;) {
    await page.locator("button[data-reset]").first().click();
    await page.locator("[data-reset-yes]").click();
    // reset.ts sets data-state: running, then done, busy (another reset runs, or a slow one) or error.
    const ended = page.locator('[data-reset-status][data-state]:not([data-state="running"])');
    try {
      await ended.waitFor({ timeout: Math.max(1000, until - Date.now()) });
    } catch {
      return `the Reset did not finish (${(await status.textContent()) ?? ""})`;
    }
    const state = await ended.getAttribute("data-state");
    if (state === "done") return null;
    if (state !== "busy" || Date.now() > until) return `the Reset said ${JSON.stringify((await status.textContent()) ?? "")}`;
    await page.waitForTimeout(3000);
  }
}

async function walk(v: Variant): Promise<string[]> {
  const id = v.meta.id;
  const problems: string[] = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  try {
    await page.goto(`${ORIGINS.presenter}/v/${id}?step=2`);
    const reset = await resetLesson(page);
    if (reset !== null) return [`${id}: ${reset}`];
    await page.keyboard.press("g");
    await page.locator("#guide").waitFor({ state: "visible", timeout: 10_000 });
    const steps = page.locator("li[data-guide-step]");
    const attack = await steps.count();
    for (let i = 0; i < attack; i++) {
      const li = steps.nth(i);
      const n = (await li.getAttribute("data-n")) ?? String(i + 1);
      const where = (await li.getAttribute("data-where")) ?? "";
      await page.keyboard.press("ArrowRight");
      const line = li.locator("[data-guide-state]");
      // The step's status line: "Running…" while it runs, then "Done" (or a note), or the failure's text.
      await page.waitForFunction(
        (el) => {
          const t = el?.textContent ?? "";
          return t !== "" && t !== "Running…";
        },
        await line.elementHandle(),
        { timeout: STEP_MS, polling: 250 },
      ).catch(() => undefined);
      const state = ((await line.textContent()) ?? "").trim();
      if (state !== "Done") {
        problems.push(`${id} step ${n}: ${state === "" ? "did not start" : state}; ${await seen(page, where)}`);
        break;
      }
      const highlight = await li.getAttribute("data-highlight");
      if (highlight !== null) {
        const found = (await li.getAttribute("data-highlight-state")) ?? "no state";
        if (found !== "found") problems.push(`${id} step ${n}: highlight ${JSON.stringify(highlight)} ${found}; ${await seen(page, where)}`);
      }
    }
    if (problems.length === 0) {
      // Through the closing slides (the fix, the recap when there is one) to the last one.
      const closing = Number(await page.locator("#guide").getAttribute("data-closing"));
      for (let c = 0; c < closing; c++) await page.keyboard.press("ArrowRight");
      const total = attack + closing;
      const count = page.locator("[data-guide-count]");
      await count.filter({ hasText: `Step ${total} / ${total}` }).waitFor({ timeout: 5000 }).catch(async () => {
        problems.push(`${id}: the stage did not reach its last slide (${(await count.textContent()) ?? ""})`);
      });
    }
  } finally {
    await context.close();
  }
  return problems;
}

test(`every highlight is found on the real stage${ONLY ? ` (${ONLY})` : ""}`, { timeout: 7_200_000 }, async () => {
  const lessons = await lessonsWithHighlights();
  assert.ok(lessons.length > 0, `no lesson with a highlight${ONLY ? ` in ${ONLY}` : ""}`);
  // A lesson that needs a profiled service shows the not-running pane instead of the Victim frame: fail at once.
  await requireServices([...new Set(lessons.flatMap((v) => v.meta.needs ?? []))]);
  const problems: string[] = [];
  for (const v of lessons) problems.push(...(await walk(v)));
  // Leave each walked target as seeded: the walks change passwords, roles, settings and sharing lists.
  const last = new Map(lessons.map((v) => [v.meta.target, v.meta.id]));
  for (const lesson of last.values()) {
    const res = await fetch(`${ORIGINS.presenter}/api/reset`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGINS.presenter },
      body: JSON.stringify({ scope: { kind: "variant", id: lesson } }),
      signal: AbortSignal.timeout(RESET_MS),
    }).catch(() => null);
    if (res?.status !== 200) problems.push(`the closing reset of ${lesson} answered ${res?.status ?? "nothing"}`);
  }
  assert.deepEqual(problems, []);
});
