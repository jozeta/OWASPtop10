// The guided stage (projector mode, the Demo step): a full-window stage where Next and Back step through
// the lesson's own Demo fences, the step's real figure sits in the narration, and one view shows at a time.
// Lifecycle and failure cases here; the per-lesson walks follow at the end of the file.
import { expect, test } from "@playwright/test";
import type { Page, Request, Route } from "@playwright/test";
import { ORIGINS, compose } from "../stack/helpers.ts";
import { attackSteps, fixSlide } from "../../presenter/src/content/guide.ts";
import { loadCatalog } from "../../presenter/src/content/load.ts";
import { VICTIM_ACTIONS } from "../../packages/trace/src/victim.ts";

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
/** Next, then wait until the step has finished (Done or a failure text); a payload typed at the human pace can take up to 2 minutes. */
async function step(page: Page): Promise<void> {
  await next(page).click();
  // Never longer than the test has left, so a slow step fails here with its own message, not as the test's generic timeout.
  const left = test.info().timeout - test.info().duration - 3000;
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: Math.max(1000, Math.min(130_000, left)) });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
});

/** Projector mode, the lesson, Guided presentation: the stage is open. */
async function openStage(page: Page, path = LESSON): Promise<void> {
  await projector(page);
  await page.goto(path);
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("#guide")).toBeVisible();
}

const count = (page: Page) => page.locator("[data-guide-count]");
/** The stage's closing slides (data-closing): always 2, the fix and then the recap (every lesson has its summary-* keys). */
const closingOf = async (page: Page): Promise<number> => Number(await page.locator("#guide").getAttribute("data-closing"));

/** Exit and Reset and replay live in the bar's More menu. */
async function menuItem(page: Page, item: "exit" | "replay"): Promise<void> {
  await page.locator("button[data-stage-menu]").click();
  await page.locator(`#stage-menu button[data-guide-${item}]`).click();
}

test("stage: the button shows only in projector mode on the Demo step, at any width", async ({ page }) => {
  await page.goto(LESSON);
  await expect(page.locator("[data-guide-start]")).toBeHidden();
  await projector(page);
  await page.goto("/v/path-traversal?step=1");
  await expect(page.locator("[data-guide-start]")).toHaveCount(0);
  await page.goto(LESSON);
  await expect(page.getByRole("button", { name: "Guided presentation" })).toBeVisible();
  // Narrower than the split layout: the stage still opens.
  await page.setViewportSize({ width: 820, height: 800 });
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("#guide")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-stage", "");
});

test("G opens the stage from the lesson page, projector mode or not, with focus on Next; G on the stage does nothing", async ({ page }) => {
  await page.goto(LESSON);
  await page.locator("[data-deck]").click({ position: { x: 4, y: 4 } });
  await expect(page.locator("[data-guide-start]")).toHaveAttribute("data-keyshortcuts", "G");
  // In a text field G is the field's.
  await page.locator("html").evaluate(() => {
    const input = document.createElement("input");
    input.id = "g-probe";
    document.body.append(input);
  });
  await page.locator("#g-probe").focus();
  await page.keyboard.press("g");
  await expect(page.locator("#guide")).toBeHidden();
  await page.locator("#g-probe").evaluate((el) => el.remove());
  // The single-key switch off: G is off too.
  await page.locator("[data-shortcuts-toggle]").first().click();
  await page.keyboard.press("g");
  await expect(page.locator("#guide")).toBeHidden();
  await page.locator("[data-shortcuts-toggle]").first().click();
  await page.locator("[data-deck]").click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("g");
  await expect(page.locator("#guide")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-projector", "");
  await expect(count(page)).toHaveText("Step 0 / 5");
  await expect(next(page)).toBeFocused();
  await page.keyboard.press("G");
  await expect(page.locator("#guide")).toBeVisible();
  await expect(count(page)).toHaveText("Step 0 / 5");
  await expect(next(page)).toBeFocused();
  // Projector mode was for the stage only: Esc puts the viewer's setting back, and it was never saved.
  expect(await page.evaluate(() => localStorage.getItem("owasptop10.projector"))).not.toBe("1");
  await page.keyboard.press("Escape");
  await expect(page.locator("#guide")).toBeHidden();
  await expect(page.locator("html")).not.toHaveAttribute("data-projector", "");
  await page.reload();
  await expect(page.locator("html")).not.toHaveAttribute("data-projector", "");
});

test("G from another step of the lesson goes to the Demo and opens the stage at its first step", async ({ page }) => {
  for (const from of ["/v/path-traversal?step=1", "/v/path-traversal?step=4"]) {
    await page.goto(from);
    await page.locator("[data-deck]").click({ position: { x: 4, y: 4 } });
    await page.keyboard.press("g");
    await expect(page).toHaveURL(/[?&]step=2(&|$)/);
    await expect(page.locator("#guide")).toBeVisible();
    await expect(count(page)).toHaveText("Step 0 / 5");
    await expect(next(page)).toBeFocused();
    expect(await page.evaluate(() => localStorage.getItem("owasptop10.projector"))).not.toBe("1");
    await page.keyboard.press("Escape");
    await expect(page.locator("html")).not.toHaveAttribute("data-projector", "");
  }
  // A plain visit to the Demo afterwards doesn't open the stage by itself.
  await page.goto(LESSON);
  await expect(page.locator("#guide")).toBeHidden();
});

test("G with projector mode already on: Esc leaves it on", async ({ page }) => {
  await projector(page);
  await page.goto(LESSON);
  await page.locator("[data-deck]").click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("g");
  await expect(page.locator("#guide")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#guide")).toBeHidden();
  await expect(page.locator("html")).toHaveAttribute("data-projector", "");
});

test("the stage covers the window: only the narration, one view and the bar", async ({ page }) => {
  await openStage(page);
  for (const sel of [".site-header", "[data-deck]", ".trace", ".panel-tools", ".keys-bar", ".site-footer", ".steps-nav"]) {
    await expect(page.locator(sel).first(), sel).toBeHidden();
  }
  const panel = (await page.locator(".victim-panel").boundingBox())!;
  const box = (await page.locator("[data-stage-box]").boundingBox())!;
  expect(panel.x).toBeGreaterThanOrEqual(box.x - 1);
  expect(panel.y).toBeGreaterThanOrEqual(box.y - 1);
  expect(panel.x + panel.width).toBeLessThanOrEqual(box.x + box.width + 1);
  expect(panel.y + panel.height).toBeLessThanOrEqual(box.y + box.height + 1);
  const buttons = await page.locator("button").evaluateAll((bs) =>
    bs.filter((b) => (b as HTMLElement).checkVisibility()).map((b) => Object.keys((b as HTMLElement).dataset).sort().join(",")),
  );
  expect(buttons.sort()).toEqual(["guideBack", "guideNext", "stageMenu"]);
  await expect(count(page)).toHaveText("Step 0 / 5");
  // One attack, the fix, then the recap: three parts, not the lesson's three modes.
  await expect(page.locator("[data-stage-pill]")).toHaveText(["1 Attack", "2 Fix", "3 Recap"]);
  await expect(page.locator('[data-stage-pill="attack"]')).toHaveAttribute("aria-current", "step");
  await expect(page.locator('[data-stage-pill="fix"]')).not.toHaveAttribute("aria-current", /.*/);
  await expect(page.locator(".stage-lead")).toHaveText("3 steps, then the fix and a recap. Press → to start.");
  // Only the Demo's Vulnerable part is on the stage; the deck keeps every fence.
  expect(await page.locator("li[data-guide-step]").evaluateAll((ls) => ls.map((l) => (l as HTMLElement).dataset["mode"]))).toEqual(["vulnerable", "vulnerable", "vulnerable"]);
  expect(await page.locator("[data-deck] figure.cmd").count()).toBeGreaterThan(3);
  // A Victim step: the Victim view only. The terminal stays connected behind it, at the view's own
  // size, invisible and inert (so the shared tmux window never shrinks or redraws).
  await expect(page.locator(".pane-victim")).toBeVisible();
  await expect(page.locator(".pane-attacker")).toBeHidden();
  await expect(page.locator(".pane-attacker")).toHaveAttribute("inert", "");
  await expect(page.locator(".pane-victim")).not.toHaveAttribute("inert", "");
  const term = page.locator("iframe[data-terminal]");
  expect(await term.getAttribute("src")).toBe(await term.getAttribute("data-src"));
  const victimBox = (await page.locator(".pane-victim").boundingBox())!;
  const attacker = await page.locator(".pane-attacker").evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height, visibility: getComputedStyle(el).visibility, display: getComputedStyle(el).display };
  });
  expect(attacker.display).not.toBe("none");
  expect(attacker.visibility).toBe("hidden");
  for (const k of ["x", "y", "width", "height"] as const) expect(Math.abs(attacker[k] - victimBox[k]), k).toBeLessThanOrEqual(1);
  // Nothing scrolls.
  expect(await page.evaluate(() => document.scrollingElement!.scrollHeight - document.scrollingElement!.clientHeight)).toBeLessThanOrEqual(0);
});

test("stage: the viewer's layout comes back and is never written", async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded") === null) {
      localStorage.setItem("owasptop10.layout", "both");
      sessionStorage.setItem("seeded", "1");
    }
  });
  await openStage(page);
  await expect(page.locator(".victim-panel")).toHaveAttribute("data-layout", "victim");
  for (let i = 0; i < 3; i++) await step(page);
  await expect(count(page)).toHaveText("Step 3 / 5");
  await expect(page.locator("#guide")).toHaveAttribute("data-stage-view", "attacker");
  await expect(page.locator(".victim-panel")).toHaveAttribute("data-layout", "attacker");
  await expect(page.locator(".pane-victim")).toBeHidden();
  await expect(page.locator(".pane-attacker")).toBeVisible();
  await expect(page.locator('li[data-guide-step]:not([hidden]) .guide-perspective')).toHaveText("Attacker · terminal");
  await page.keyboard.press("Escape");
  await expect(page.locator("#guide")).toBeHidden();
  await expect(page.locator(".victim-panel")).toHaveAttribute("data-layout", "both");
  expect(await page.evaluate(() => localStorage.getItem("owasptop10.layout"))).toBe("both");
  const term = page.locator("iframe[data-terminal]");
  expect(await term.getAttribute("src")).toBe(await term.getAttribute("data-src"));
  await expect(page.locator("html")).not.toHaveAttribute("data-stage", "");
});

test("stage: Esc closes the menu first, then the stage; focus returns to the Guided presentation button", async ({ page }) => {
  await openStage(page);
  await expect(page.locator("[data-guide-start]")).toHaveAttribute("aria-expanded", "true");
  await expect(next(page)).toBeFocused();
  const more = page.locator("button[data-stage-menu]");
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#stage-menu button[data-guide-replay]")).toBeVisible();
  await expect(page.locator("#stage-menu button[data-guide-exit]")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#stage-menu")).toBeHidden();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(more).toBeFocused();
  await expect(page.locator("#guide")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#guide")).toBeHidden();
  await expect(page.locator("[data-deck]")).toBeVisible();
  await expect(page.locator("[data-guide-start]")).toBeFocused();
  await expect(page.locator("[data-guide-home]")).toHaveCount(0);
  // Exit in the menu does the same.
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await more.click();
  await page.locator("button[data-guide-exit]").click();
  await expect(page.locator("#guide")).toBeHidden();
  await expect(page.locator("[data-guide-start]")).toBeFocused();
  await expect(page.locator("[data-guide-start]")).toHaveAttribute("aria-expanded", "false");
  // The deck's own buttons still work afterwards.
  await page.locator("[data-deck] figure.cmd button[data-open-victim]").first().click();
  await expect(page.locator("[data-victim-address]")).toHaveText(/doc=travel-policy\.txt$/);
});

test("stage: the More menu opens upward above the live view, never over the count, and closes when focus leaves it", async ({ page }) => {
  await openStage(page);
  const more = page.locator("button[data-stage-menu]");
  await more.click();
  const menu = (await page.locator("#stage-menu").boundingBox())!;
  const countBox = (await count(page).boundingBox())!;
  const bar = (await page.locator(".stage-bar").boundingBox())!;
  expect(menu.y + menu.height, "opens upward, above the bar").toBeLessThanOrEqual(bar.y + 1);
  const overlaps = menu.x < countBox.x + countBox.width && countBox.x < menu.x + menu.width && menu.y < countBox.y + countBox.height && countBox.y < menu.y + menu.height;
  expect(overlaps, "the menu never covers Step n / N").toBe(false);
  // It is on top of the live view: what is under each item's centre is the item itself.
  for (const item of ["replay", "exit"]) {
    const b = (await page.locator(`#stage-menu button[data-guide-${item}]`).boundingBox())!;
    expect(await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest("#stage-menu") !== null, [b.x + b.width / 2, b.y + b.height / 2]), item).toBe(true);
  }
  // Focus moving on (Tab past the menu, or to Next) closes it.
  await next(page).focus();
  await expect(page.locator("#stage-menu")).toBeHidden();
  await expect(more).toHaveAttribute("aria-expanded", "false");
});

test("stage: the terminal stays connected from slide to slide, and runs the lesson's command", async ({ page }) => {
  test.setTimeout(120_000);
  await resetTarget("path-traversal");
  await clearLine();
  await openStage(page);
  await oneClient();
  const term = page.locator("iframe[data-terminal]");
  const src = await term.getAttribute("src");
  expect(src).toBe(await term.getAttribute("data-src"));
  // Counts the frame's loads from here on: a reconnect would be one.
  await term.evaluate((f) => {
    (window as unknown as { termLoads: number }).termLoads = 0;
    f.addEventListener("load", () => ((window as unknown as { termLoads: number }).termLoads += 1));
  });
  // Victim, victim, terminal: the attack.
  for (let i = 0; i < 3; i++) {
    await step(page);
    await expect(stateOf(page), `step ${i + 1}`).toHaveText("Done");
    expect(await term.getAttribute("src"), `step ${i + 1}`).toBe(src);
    if (i === 2) {
      const command = (await page.locator("li[data-guide-step]:not([hidden]) figure.cmd code").textContent()) ?? "";
      await expect.poll(() => shown(command), { timeout: 20_000 }).toBe(1);
      // It ran: the shell printed /etc/passwd's root line.
      await expect.poll(pane, { timeout: 20_000 }).toMatch(/root:x:0:0/);
    }
  }
  // The fix slide hides both panes, and the terminal stays connected behind it.
  await next(page).click();
  await expect(page.locator("#guide")).toHaveAttribute("data-stage-view", "fix");
  expect(await term.getAttribute("src")).toBe(src);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { termLoads: number }).termLoads)).toBe(0);
  await clearLine();
});

/** The stage's terminal clear (before a presentation's first terminal step): it runs nothing, so counts of runs skip it. */
function isClear(r: Request): boolean {
  return r.postData() === '{"clear":true}';
}

/** Records every POST to /api/terminal/send from now on, as its kind: clear, stop, type or send. */
function terminalPosts(page: Page): string[] {
  const kinds: string[] = [];
  page.on("request", (r) => {
    if (!r.url().endsWith("/api/terminal/send") || r.method() !== "POST") return;
    const body = JSON.parse(r.postData() ?? "{}") as Record<string, unknown>;
    kinds.push(body["clear"] === true ? "clear" : body["stop"] === true ? "stop" : body["type"] === true ? "type" : "send");
  });
  return kinds;
}

/** Answers type requests with 204 without typing (the clear and the stop reach keys.py, unless `clear` answers them). */
async function routeTyping(page: Page, clear?: (n: number) => { status: number; body: string } | null, typed: () => Promise<void> = async () => {}): Promise<void> {
  let clears = 0;
  await page.route("**/api/terminal/send", async (r) => {
    const body = JSON.parse(r.request().postData() ?? "{}") as Record<string, unknown>;
    if (body["type"] === true) {
      await typed();
      return r.fulfill({ status: 204, body: "" });
    }
    if (body["clear"] === true && clear) {
      clears += 1;
      const answer = clear(clears);
      if (answer) return r.fulfill({ status: answer.status, contentType: "application/json", body: answer.body });
    }
    return r.continue();
  });
}

test("stage: another lesson's first terminal step starts on a terminal free of the earlier lesson's output", async ({ page }) => {
  test.setTimeout(150_000);
  await resetTarget("path-traversal");
  await clearLine();
  const posts = terminalPosts(page);
  await openStage(page);
  await oneClient();
  // Lesson A: victim, victim, terminal; the terminal step prints /etc/passwd. The victim steps leave the
  // shared terminal alone; the terminal step clears it, then types.
  for (let i = 0; i < 2; i++) {
    await step(page);
    await expect(stateOf(page), `step ${i + 1}`).toHaveText("Done");
  }
  expect(posts, "a victim step never clears the terminal").toEqual([]);
  await step(page);
  await expect(stateOf(page), "step 3").toHaveText("Done");
  expect(posts).toEqual(["clear", "type"]);
  const command = (await page.locator("li[data-guide-step]:not([hidden]) figure.cmd code").textContent()) ?? "";
  await expect.poll(pane, { timeout: 20_000 }).toMatch(/root:x:0:0/);
  // Lesson B: G opens its stage (nothing is cleared yet), and its first step (a terminal one) clears first.
  posts.length = 0;
  await routeTyping(page);
  await page.goto("/v/sqli-sqlmap?step=2");
  await expect(page.locator("html")).toHaveAttribute("data-lesson-bar", "split");
  await page.locator("[data-deck]").click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("g");
  await expect(page.locator("#guide")).toBeVisible();
  await expect(count(page)).toHaveText(/^Step 0 \//);
  expect(posts, "opening the stage clears nothing by itself").toEqual([]);
  const cleared = page.waitForResponse((r) => r.url().endsWith("/api/terminal/send") && (r.request().postData() ?? "") === '{"clear":true}');
  await step(page);
  expect((await cleared).status()).toBe(204);
  expect(posts).toEqual(["clear", "type"]);
  await expect.poll(pane, { timeout: 10_000, message: "lesson A's output is gone" }).not.toMatch(/root:x:0:0/);
  expect(await shown(command), "and so is its command").toBe(0);
  await clearLine();
});

const BUSY = { status: 409, body: JSON.stringify({ error: "the terminal is busy typing" }) };

test("stage: a clear that meets a run in progress (409 busy) waits and tries again, never stopping that run, then types", async ({ page }) => {
  const posts = terminalPosts(page);
  await routeTyping(page, (n) => (n <= 2 ? BUSY : { status: 204, body: "" }));
  await openStage(page, "/v/sqli-sqlmap?step=2");
  await step(page);
  await expect(stateOf(page)).toHaveText("Done");
  expect(posts, "no stop: the run may be another tab's").toEqual(["clear", "clear", "clear", "type"]);
});

test("stage: a clear that stays busy gives up after about 3 s and the step goes on; closing the stage ends its retries", async ({ page }) => {
  const posts = terminalPosts(page);
  await routeTyping(page, () => BUSY);
  await openStage(page, "/v/sqli-sqlmap?step=2");
  const started = Date.now();
  await step(page);
  expect(posts).toEqual(["clear", "clear", "clear", "clear", "clear", "type"]);
  expect(Date.now() - started, "about the 3.25 s backoff").toBeGreaterThan(3000);
  // Again, but the stage closes while the clear waits to try again: nothing more is sent.
  await page.reload();
  posts.length = 0;
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("#guide")).toBeVisible();
  await next(page).click();
  await expect.poll(() => posts.length).toBe(1);
  await page.keyboard.press("Escape");
  await expect(page.locator("#guide")).toBeHidden();
  await page.waitForTimeout(3500);
  expect(posts, "no clear after the stage closed, and no type").toEqual(["clear"]);
});

test("stage: a Reset while a terminal step runs doesn't mark the terminal for a clear: that step's output is new", async ({ page }) => {
  const posts = terminalPosts(page);
  let release: () => void = () => {};
  let typedOnce = false;
  await routeTyping(
    page,
    () => ({ status: 204, body: "" }),
    () => {
      if (typedOnce) return Promise.resolve();
      typedOnce = true;
      return new Promise<void>((resolve) => (release = resolve));
    },
  );
  await openStage(page, "/v/sqli-sqlmap?step=2");
  await next(page).click();
  await expect.poll(() => posts).toEqual(["clear", "type"]);
  // The step is still running (its type request is held): a Reset lands now.
  await page.evaluate(() => document.dispatchEvent(new CustomEvent("presenter:reset", { detail: { state: "done" } })));
  release();
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true");
  await expect(stateOf(page)).toHaveText("Done");
  await step(page);
  expect(posts, "the next terminal step types without a clear").toEqual(["clear", "type", "type"]);
});

test("stage: a clear refused because a command still runs leaves the terminal and the step goes on", async ({ page }) => {
  const posts = terminalPosts(page);
  await routeTyping(page, () => ({ status: 409, body: JSON.stringify({ error: "the command before is still running" }) }));
  await openStage(page, "/v/sqli-sqlmap?step=2");
  await step(page);
  await expect(stateOf(page)).toHaveText("Done");
  expect(posts).toEqual(["clear", "type"]);
});

test("stage: after a plain Reset, the next terminal step clears the terminal again; without one it doesn't", async ({ page }) => {
  const posts = terminalPosts(page);
  await routeTyping(page, () => ({ status: 204, body: "" }));
  await openStage(page, "/v/sqli-sqlmap?step=2"); // its first two steps are terminal commands
  await step(page);
  await expect(stateOf(page)).toHaveText("Done");
  expect(posts).toEqual(["clear", "type"]);
  // A Reset from the lesson page while the stage is open (no replay asked): the next terminal run is a re-run.
  await page.evaluate(() => document.dispatchEvent(new CustomEvent("presenter:reset", { detail: { state: "done" } })));
  await step(page);
  await expect(stateOf(page)).toHaveText("Done");
  expect(posts).toEqual(["clear", "type", "clear", "type"]);
  // Without a Reset, the next terminal step types into the terminal as it is.
  await step(page);
  expect(posts.slice(4)).toEqual(["type"]);
});

test("stage: Space and Shift+R follow the single-key switch; the arrows always step", async ({ page }) => {
  await openStage(page);
  // Off: Space and Shift+R do nothing (focus on the page, not on a button, whose own Space is a click).
  await page.locator("[data-shortcuts-toggle]").evaluate((b) => (b as HTMLButtonElement).click());
  await expect(page.locator("[data-shortcuts-toggle]").first()).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("[data-guide-replay]")).not.toHaveAttribute("aria-keyshortcuts", /.*/);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(" ");
  await page.keyboard.press("Shift+R");
  await page.waitForTimeout(300);
  await expect(count(page)).toHaveText("Step 0 / 5");
  await expect(page.locator("[data-reset-confirm]")).toBeHidden();
  await page.keyboard.press("ArrowRight");
  await expect(count(page)).toHaveText("Step 1 / 5");
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
  // On: Space is Next, Shift+R asks for the reset of Reset and replay.
  await page.locator("[data-shortcuts-toggle]").evaluate((b) => (b as HTMLButtonElement).click());
  await expect(page.locator("[data-guide-replay]")).toHaveAttribute("aria-keyshortcuts", "Shift+R");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(" ");
  await expect(count(page)).toHaveText("Step 2 / 5");
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Shift+R");
  await expect(page.locator("[data-reset-confirm]")).toBeVisible();
  // The confirmation is a dialog over the stage, centred.
  const dialog = (await page.locator("[data-reset-confirm]").boundingBox())!;
  expect(Math.abs(dialog.x + dialog.width / 2 - 640)).toBeLessThan(4);
  // Its Escape cancels it, and the stage stays open.
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-reset-confirm]")).toBeHidden();
  await expect(page.locator("#guide")).toBeVisible();
  await expect(page.locator("[data-stage-pill]").first()).toBeVisible();
});

test("stage: a click on the narration is Next; a click on a bar button is not a second Next", async ({ page }) => {
  await openStage(page);
  await next(page).click();
  await expect(count(page)).toHaveText("Step 1 / 5");
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
  await page.waitForTimeout(300);
  await expect(count(page)).toHaveText("Step 1 / 5");
  // The menu button opens the menu and doesn't step either.
  await page.locator("button[data-stage-menu]").click();
  await page.locator("button[data-stage-menu]").click();
  await expect(count(page)).toHaveText("Step 1 / 5");
  await page.locator("li[data-guide-step]:not([hidden]) .guide-caption").click();
  await expect(count(page)).toHaveText("Step 2 / 5");
});

test("stage: P closes it", async ({ page }) => {
  await openStage(page);
  await page.keyboard.press("p");
  await expect(page.locator("#guide")).toBeHidden();
  await expect(page.locator("html")).not.toHaveAttribute("data-stage", "");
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
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 3 / 5");
  await expect(stateOf(page)).toHaveText(/^Not sent/);
  await page.unrouteAll();
  await step(page);
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 3 / 5");
  await expect(stateOf(page)).toHaveText("Done");
});

test("a terminal held by a run this page no longer knows (a reloaded tab): the busy answer makes the page stop it, and Next then runs", async ({ page }) => {
  await projector(page);
  await openGuide(page);
  await step(page);
  await step(page);
  const stops: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/terminal/send") && r.method() === "POST" && r.postData()?.includes('"stop"')) stops.push(r.postData() ?? "");
  });
  // The first type request finds the keys service busy with an earlier tab's run.
  let held = true;
  await page.route("**/api/terminal/send", async (r) => {
    const body = r.request().postData() ?? "";
    if (held && body.includes('"type":true')) {
      held = false;
      return r.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "the terminal is busy typing" }) });
    }
    return r.fallback();
  });
  await step(page);
  await expect(stateOf(page)).toHaveText(/busy/);
  // A bare stop (exact Origin, as every send): it ends whatever run holds the terminal.
  await expect.poll(() => stops).toEqual([JSON.stringify({ stop: true })]);
  await step(page);
  await expect(stateOf(page)).toHaveText("Done");
});

test("a run that would type into a command still running is refused, and the step says so", async ({ page }) => {
  await projector(page);
  await openGuide(page);
  await step(page);
  await step(page);
  await page.route("**/api/terminal/send", (r) => r.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "the command before is still running" }) }));
  await step(page);
  await expect(stateOf(page)).toHaveText("Not sent: the command before is still running (press Ctrl+C in the terminal)");
});

test("a command still running after the wait (200 running): the step is done with a note, Next moves on, and the next terminal step is refused until Ctrl+C", async ({ page }) => {
  await projector(page);
  await openGuide(page, "/v/sqli-sqlmap?step=2"); // its first two steps are terminal commands
  let typed = 0;
  await page.route("**/api/terminal/send", async (r) => {
    if (!(r.request().postData() ?? "").includes('"type":true')) return r.fulfill({ status: 204, body: "" });
    typed += 1;
    if (typed === 1) return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ running: true }) });
    if (typed === 2) return r.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "the command before is still running" }) });
    return r.fulfill({ status: 204, body: "" }); // after Ctrl+C the shell is back in front
  });
  await step(page);
  await expect(count(page)).toHaveText(/^Step 1 \//);
  await expect(stateOf(page)).toHaveText("Done, still running; press Ctrl+C in the terminal before the next command");
  await step(page);
  await expect(count(page)).toHaveText(/^Step 2 \//);
  await expect(stateOf(page)).toHaveText("Not sent: the command before is still running (press Ctrl+C in the terminal)");
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true");
  await step(page);
  await expect(count(page)).toHaveText(/^Step 2 \//);
  await expect(stateOf(page)).toHaveText("Done");
  expect(typed).toBe(3);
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
  // The intranet's staff sign-in (session-fixation's Demo has no victim step any more).
  ["/v/brute-force-hydra?step=2", "staff", "linnea.forsberg"],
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

test("a fill that is replaced mid-typing: the pointer never clicks Sign in and the step fails", async ({ page }) => {
  test.setTimeout(120_000);
  await resetTarget("sqli-auth-bypass");
  await projector(page);
  await openGuide(page, "/v/sqli-auth-bypass?step=2");
  await step(page); // the name
  await expect(stateOf(page)).toHaveText("Done");
  // Count the pointer's clicks (its ripple class) from here on.
  await page.evaluate(() => {
    const p = document.querySelector("[data-guide-pointer]")!;
    (window as unknown as { clicks: number }).clicks = 0;
    let on = false;
    new MutationObserver(() => {
      const now = p.classList.contains("is-click");
      if (now && !on) { (window as unknown as { clicks: number }).clicks += 1; }
      on = now;
    }).observe(p, { attributes: true, attributeFilter: ["class"] });
  });
  const li = page.locator("li[data-guide-step]:not([hidden])");
  const fieldName = (await page.locator("li[data-guide-step]").nth(1).getAttribute("data-field"))!;
  await next(page).click();
  const field = page.frameLocator("iframe[data-victim]").locator(`[name="${fieldName}"]`);
  await expect.poll(async () => (await field.inputValue()).length, { timeout: 30_000 }).toBeGreaterThan(0);
  // Another fill reaches the page while it types: the first one is refused as superseded.
  await page.evaluate((name) => {
    const f = document.querySelector<HTMLIFrameElement>("iframe[data-victim]")!;
    f.contentWindow!.postMessage({ type: "nordvik:fill", id: "intruder", field: name, value: "x", ms: 0 }, new URL(f.src).origin);
  }, fieldName);
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 60_000 });
  await expect(li.locator("[data-guide-state]")).toHaveText("Not typed: a newer request replaced it.");
  await page.waitForTimeout(2500);
  expect(await page.evaluate(() => (window as unknown as { clicks: number }).clicks), "only the click on the field, none on Sign in").toBe(1);
});

test("with reduced motion the pointer jumps and the action still happens", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await projector(page);
  await openGuide(page);
  await step(page);
  await expect(page.locator("[data-guide-pointer]")).toBeVisible();
  // It jumped: no animation ran or is running, and it rests just below the address bar, in the Victim pane.
  expect(await page.locator("[data-guide-pointer]").evaluate((el) => el.getAnimations().length)).toBe(0);
  const bar = (await page.locator(".victim-address .address-url").boundingBox())!;
  const pane = (await page.locator("iframe[data-victim]").boundingBox())!;
  const p = (await page.locator("[data-guide-pointer]").boundingBox())!;
  expect(p.x + p.width / 2 >= bar.x && p.x + p.width / 2 <= bar.x + bar.width, "under the bar").toBe(true);
  expect(p.y >= bar.y + bar.height, "below the bar, not on it").toBe(true);
  expect(p.y >= pane.y && p.y + p.height <= pane.y + pane.height + 1, "inside the Victim pane").toBe(true);
  await expect(page.locator("[data-victim-address]")).toHaveText(/doc=travel-policy\.txt$/);
});

// ---- the stage's choreography: the pointer, and typing at a person's pace ---------------------------

test.describe("stage choreography", () => {
  /** Samples `read` every 100 ms while `act` runs, until `done` says so; returns what it saw. */
  async function sample<T>(page: Page, read: () => Promise<T>, done: (v: T) => boolean, ms = 60_000): Promise<T[]> {
    const seen: T[] = [];
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const v = await read();
      seen.push(v);
      if (done(v)) break;
      await page.waitForTimeout(100);
    }
    return seen;
  }

  type Box = { x: number; y: number; width: number; height: number };
  const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

  test("a victim step: the pointer clicks the field and steps aside, the payload appears key by key, then the form submits", async ({ page }) => {
    test.setTimeout(120_000);
    await resetTarget("sqli-auth-bypass");
    await projector(page);
    await openGuide(page, "/v/sqli-auth-bypass?step=2");
    const li = page.locator("li[data-guide-step]").first();
    const fieldName = (await li.getAttribute("data-field"))!;
    const payload = ((await page.locator("[data-deck] figure.cmd code").first().textContent()) ?? "").replace(/\n+$/, "");
    expect(payload).toBe("admin' -- -");
    const field = page.frameLocator("iframe[data-victim]").locator(`[name="${fieldName}"]`);
    let atFirstKey: boolean | null = null;
    await next(page).click();
    const values = await sample(
      page,
      async () => {
        const v = await field.inputValue();
        if (v !== "" && atFirstKey === null) {
          const pointer = (await page.locator("[data-guide-pointer]").boundingBox())!;
          const box = (await field.boundingBox())!;
          atFirstKey = !overlaps(pointer, box);
        }
        return v;
      },
      (v) => v === payload,
    );
    const prefixes = new Set(values.filter((v) => v.length > 0 && v.length < payload.length && payload.startsWith(v)));
    expect(prefixes.size, `typed key by key: ${JSON.stringify([...prefixes])}`).toBeGreaterThanOrEqual(3);
    expect(atFirstKey, "the pointer has stepped off the field when the first key appears").toBe(true);
    await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 30_000 });
    await expect(stateOf(page)).toHaveText("Done");
    // Step 2: the password, then the pointer clicks Sign in and the page submits.
    await step(page);
    await expect(stateOf(page)).toHaveText("Done");
    await expect(page.frameLocator("iframe[data-victim]").locator("body")).toContainText("Welcome back, admin");
  });

  test("while a fill types, the pointer never covers the field", async ({ page }) => {
    test.setTimeout(120_000);
    await resetTarget("sqli-auth-bypass");
    await projector(page);
    await openGuide(page, "/v/sqli-auth-bypass?step=2");
    const li = page.locator("li[data-guide-step]").first();
    expect(await li.getAttribute("data-where")).toBe("victim");
    const fieldName = (await li.getAttribute("data-field"))!;
    const payload = ((await page.locator("[data-deck] figure.cmd code").first().textContent()) ?? "").replace(/\n+$/, "");
    const field = page.frameLocator("iframe[data-victim]").locator(`[name="${fieldName}"]`);
    await next(page).click();
    // From the first typed character to the last: the pointer's box and the field's box, every 100 ms.
    const seen = await sample(
      page,
      async () => {
        const value = await field.inputValue();
        if (value === "") return { value, pointer: null, box: null };
        return { value, pointer: await page.locator("[data-guide-pointer]").boundingBox(), box: await field.boundingBox() };
      },
      (v) => v.value === payload,
    );
    const typing = seen.filter((v) => v.value !== "");
    expect(typing.length, "samples while typing").toBeGreaterThanOrEqual(3);
    for (const v of typing) {
      expect(v.pointer && v.box, "the pointer and the field are both laid out").toBeTruthy();
      expect(overlaps(v.pointer!, v.box!), `at ${JSON.stringify(v.value)}: pointer ${JSON.stringify(v.pointer)} over field ${JSON.stringify(v.box)}`).toBe(false);
    }
    await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 30_000 });
    await expect(stateOf(page)).toHaveText("Done");
  });

  test("a victim-link step types the path into the address bar, then loads it", async ({ page }) => {
    test.setTimeout(120_000);
    await resetTarget("path-traversal");
    await projector(page);
    await openGuide(page);
    const address = page.locator("[data-victim-address]");
    const row = page.locator(".victim-address");
    await next(page).click();
    const seen = await sample(
      page,
      async () => ({ text: (await address.textContent()) ?? "", typing: await row.evaluate((el) => el.classList.contains("is-typing")) }),
      (v) => !v.typing && /doc=travel-policy\.txt$/.test(v.text),
    );
    expect(seen.some((v) => v.typing), "the bar showed a caret while typing").toBe(true);
    await expect(address).toHaveText(/doc=travel-policy\.txt$/);
    const final = (await address.textContent())!;
    const partial = seen.filter((v) => v.typing && v.text.startsWith(ORIGINS.intranet) && v.text.length > ORIGINS.intranet.length && v.text.length < final.length && final.startsWith(v.text));
    expect(partial.length, `a strict prefix of ${final} was shown: ${JSON.stringify(seen.map((v) => v.text))}`).toBeGreaterThan(0);
    await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
    await expect(stateOf(page)).toHaveText("Done");
  });

  test("an attacker-web step types the attacker's page into the address bar", async ({ page }) => {
    test.setTimeout(120_000);
    await resetTarget("csrf-get");
    await clearLine();
    await projector(page);
    await openGuide(page, "/v/csrf-get?step=2");
    for (let i = 0; i < 3; i++) await step(page);
    await expect(page.locator("li[data-guide-step]").nth(3)).toHaveAttribute("data-where", "attacker-web");
    const address = page.locator("[data-victim-address]");
    await next(page).click();
    const seen = await sample(
      page,
      async () => ({ text: (await address.textContent()) ?? "", typing: await page.locator(".victim-address").evaluate((el) => el.classList.contains("is-typing")) }),
      (v) => !v.typing && v.text.includes("/csrf/"),
    );
    const typed = seen.filter((v) => v.typing);
    expect(typed.length).toBeGreaterThan(0);
    expect(typed.every((v) => v.text.startsWith(ORIGINS.collector)), JSON.stringify(typed)).toBe(true);
    expect(typed.some((v) => v.text.length > ORIGINS.collector.length && !v.text.includes("/csrf/einvoice/")), "seen mid-way").toBe(true);
    await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
    await expect(stateOf(page)).toHaveText("Done");
    expect(await page.locator("iframe[data-victim]").getAttribute("src")).toContain(`${ORIGINS.collector}/csrf/`);
    await clearLine();
  });

  test("a victim-mail step opens the mailbox by typing its address", async ({ page }) => {
    const lesson = GUIDED.find((v) => attackSteps(v).some((s) => s.where === "victim-mail"));
    test.skip(!lesson, "no lesson has a victim-mail step in its attack yet");
    test.setTimeout(240_000);
    await resetTarget(lesson!.meta.id);
    await clearLine();
    await projector(page);
    await openGuide(page, `/v/${lesson!.meta.id}?step=2`);
    const at = attackSteps(lesson!).findIndex((s) => s.where === "victim-mail");
    for (let i = 0; i < at; i++) await step(page);
    const address = page.locator("[data-victim-address]");
    await next(page).click();
    const seen = await sample(
      page,
      async () => ({ text: (await address.textContent()) ?? "", typing: await page.locator(".victim-address").evaluate((el) => el.classList.contains("is-typing")) }),
      (v) => !v.typing && v.text.includes("/login"),
    );
    expect(seen.some((v) => v.typing && v.text.startsWith(ORIGINS.mail))).toBe(true);
    await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
    await expect(stateOf(page)).toHaveText("Done");
    // The lesson's next step types the mailbox password into Fjordpost Mail's own sign-in (nordvik:fill, the fifth
    // frame.js) and signs in: the inbox opens on the stage.
    const following = attackSteps(lesson!)[at + 1];
    expect(following?.where, "a victim-mail step is followed by its mailbox password").toBe("victim");
    expect(following?.field).toBe("secret");
    await step(page);
    await expect(stateOf(page)).toHaveText("Done");
    const frame = page.frameLocator("iframe[data-victim]");
    await expect(frame.locator("h1")).toHaveText("Inbox");
    await expect(page.locator("[data-victim-address]")).toHaveText(`${ORIGINS.mail}/`);
    await clearLine();
  });

  /** The pane's last line that holds a strict prefix (5 characters or more) of `command`, or null. */
  function strictPrefix(screen: string, command: string): string | null {
    const lines = screen.split("\n").map((l) => l.trimEnd()).filter((l) => l !== "");
    const last = lines.at(-1) ?? "";
    for (let k = command.length - 1; k >= 5; k--) if (last.endsWith(command.slice(0, k))) return command.slice(0, k);
    return null;
  }

  /** Records, from now on, every data-stage-transition value on <html> and whether a terminal iframe was ever display: none. */
  async function recordStage(page: Page): Promise<void> {
    await page.evaluate(() => {
      const w = window as unknown as { stageRec: { transitions: (string | null)[]; termNone: boolean; attackerShown: boolean } };
      w.stageRec = { transitions: [], termNone: false, attackerShown: false };
      new MutationObserver(() => w.stageRec.transitions.push(document.documentElement.getAttribute("data-stage-transition"))).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-stage-transition"],
      });
      const look = () => {
        for (const f of document.querySelectorAll<HTMLElement>(".terminal-frame iframe")) if (getComputedStyle(f).display === "none") w.stageRec.termNone = true;
        const a = document.querySelector<HTMLElement>(".pane-attacker");
        if (a && a.checkVisibility({ visibilityProperty: true } as CheckVisibilityOptions)) w.stageRec.attackerShown = true;
        requestAnimationFrame(look);
      };
      look();
    });
  }
  const record = (page: Page) => page.evaluate(() => (window as unknown as { stageRec: { transitions: (string | null)[]; termNone: boolean; attackerShown: boolean } }).stageRec);

  test("an attacker-terminal step slides to the terminal, types the command key by key, then runs it", async ({ page }) => {
    test.setTimeout(180_000);
    await resetTarget("path-traversal");
    await clearLine();
    await projector(page);
    await openGuide(page);
    // Read while every figure is still in the deck (the stage moves the shown step's figure into its slot).
    const command = ((await page.locator("[data-deck] figure.cmd code").nth(2).textContent()) ?? "").replace(/\n+$/, "");
    expect(command).toContain("curl");
    await oneClient();
    await step(page);
    await step(page);
    // Before the first terminal step the attacker pane is laid out but hidden and inert (the terminal stays connected behind it).
    await expect(page.locator(".pane-attacker")).toBeHidden();
    await expect(page.locator(".pane-attacker")).toHaveAttribute("inert", "");
    await expect(page.locator("li[data-guide-step]").nth(2)).toHaveAttribute("data-where", "attacker-terminal");
    await recordStage(page);
    await next(page).click();
    await expect.poll(async () => (await record(page)).transitions, { timeout: 5_000 }).toContain("out");
    await expect(page.locator("#guide")).toHaveAttribute("data-stage-view", "attacker");
    await expect(page.locator(".pane-victim")).toBeHidden();
    await expect(page.locator(".pane-attacker")).toBeVisible();
    const prefixes = new Set<string>();
    const until = Date.now() + 60_000;
    while (Date.now() < until && (await next(page).getAttribute("aria-disabled")) === "true") {
      const p = strictPrefix(await pane(), command);
      if (p !== null) prefixes.add(p);
    }
    expect(prefixes.size, `typed key by key: ${JSON.stringify([...prefixes])}`).toBeGreaterThanOrEqual(2);
    await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 30_000 });
    await expect(stateOf(page)).toHaveText("Done");
    expect(await shown(command)).toBe(1);
    await expect.poll(pane, { timeout: 20_000 }).toMatch(/root:x:0:0/);
    const rec = await record(page);
    expect(rec.transitions).toEqual(["out", "in", null]);
    expect(rec.termNone, "no terminal iframe was ever display: none").toBe(false);
    await clearLine();
  });

  test("stage with reduced motion: the pointer jumps, the text appears at once, the action still happens", async ({ page }) => {
    test.setTimeout(240_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await resetTarget("sqli-auth-bypass");
    await projector(page);
    await openGuide(page, "/v/sqli-auth-bypass?step=2");
    await recordStage(page);
    const li = page.locator("li[data-guide-step]");
    const frame = page.frameLocator("iframe[data-victim]");
    // Steps 1 and 2: every value the page gives the field is recorded; none may be a part of the payload.
    for (const n of [0, 1]) {
      const name = (await li.nth(n).getAttribute("data-field"))!;
      const payload = ["admin' -- -", "x"][n]!; // the lesson's sign-in fences: name, then any password
      const field = frame.locator(`[name="${name}"]`);
      await expect(field).toHaveValue("");
      // Every value the page gives the field is kept in window.name, which survives the sign-in's navigation.
      await field.evaluate((el) => {
        const input = el as HTMLInputElement;
        const seen: string[] = [];
        const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!;
        const note = (v: string) => {
          seen.push(v);
          window.name = JSON.stringify(seen);
        };
        window.name = "[]";
        Object.defineProperty(input, "value", { configurable: true, get: () => desc.get!.call(input), set: (v: string) => (note(v), desc.set!.call(input, v)) });
        input.addEventListener("input", () => note(desc.get!.call(input)));
      });
      await next(page).click();
      expect(await page.locator("[data-guide-pointer]").evaluate((el) => el.getAnimations().length), "the pointer jumps").toBe(0);
      if (n === 0) await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 30_000 });
      else await expect(frame.locator("body")).toContainText("Welcome back, admin", { timeout: 30_000 });
      const seen = JSON.parse(await frame.locator("body").evaluate(() => window.name)) as string[];
      const parts = seen.filter((v) => v.length > 0 && v.length < payload.length && payload.startsWith(v));
      expect(parts, `no prefix of ${payload} in ${JSON.stringify(seen)}`).toEqual([]);
      expect(seen.at(-1), `the whole payload arrives: ${JSON.stringify(seen)}`).toBe(payload);
      await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 30_000 });
      await expect(stateOf(page)).toHaveText("Done");
    }
    expect((await record(page)).transitions, "no data-stage-transition under reduced motion").toEqual([]);
    expect(await page.evaluate(() => document.documentElement.hasAttribute("data-stage-transition"))).toBe(false);

    // path-traversal step 3: the command is typed into the terminal and runs.
    await resetTarget("path-traversal");
    await clearLine();
    await page.goto("/v/path-traversal?step=2");
    await page.getByRole("button", { name: "Guided presentation" }).click();
    await expect(page.locator("#guide")).toBeVisible();
    const command = ((await page.locator("[data-deck] figure.cmd code").nth(2).textContent()) ?? "").replace(/\n+$/, "");
    await oneClient();
    await recordStage(page);
    await step(page);
    await step(page);
    await step(page);
    await expect(stateOf(page)).toHaveText("Done");
    await expect.poll(() => shown(command), { timeout: 20_000 }).toBe(1);
    await expect.poll(pane, { timeout: 20_000 }).toMatch(/root:x:0:0/);
    expect((await record(page)).transitions, "no data-stage-transition under reduced motion").toEqual([]);
    await clearLine();
  });

  test("stage: focus starts on Next, stays in the stage while it steps, and the live region says each step", async ({ page }) => {
    test.setTimeout(120_000);
    await resetTarget("path-traversal");
    await projector(page);
    await openGuide(page);
    await expect(next(page)).toBeFocused();
    // The narration is not a live region (it would read the whole card); the polite one beside it is.
    await expect(page.locator(".stage-narration")).toHaveAttribute("aria-live", "off");
    await expect(page.locator("[data-guide-live]")).toHaveAttribute("aria-live", "polite");
    await page.locator("[data-guide-live]").evaluate((el) => {
      const w = window as unknown as { liveSaid: string[] };
      w.liveSaid = [];
      new MutationObserver(() => w.liveSaid.push(el.textContent ?? "")).observe(el, { childList: true, characterData: true, subtree: true });
    });
    for (let n = 1; n <= 2; n++) {
      await page.keyboard.press("Enter");
      await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 60_000 });
      await expect(stateOf(page)).toHaveText("Done");
      const inStage = await page.evaluate(() => document.activeElement?.closest("#guide") !== null && document.activeElement?.closest("#guide") !== undefined);
      expect(inStage, `focus is in the stage after step ${n}`).toBe(true);
      await expect(next(page), `focus is on Next after step ${n}`).toBeFocused();
    }
    const said = await page.evaluate(() => (window as unknown as { liveSaid: string[] }).liveSaid);
    const at = (re: RegExp) => said.findIndex((t) => re.test(t));
    expect(at(/^Step 1 of 5\. Vulnerable\. /), JSON.stringify(said)).toBeGreaterThanOrEqual(0);
    expect(at(/^Step 1: Done$/), JSON.stringify(said)).toBeGreaterThan(at(/^Step 1 of 5\. /));
    expect(at(/^Step 2 of 5\. /), JSON.stringify(said)).toBeGreaterThan(at(/^Step 1: Done$/));
    // Step 2 has a highlight (guide-2-highlight), so its end message names it (R13).
    expect(at(/^Step 2: Done\. Look at: root:x:0:0:root:\/root:\/bin\/bash\.$/), JSON.stringify(said)).toBeGreaterThan(at(/^Step 2 of 5\. /));
  });

  test("the bot's status is unhidden before its text is set, so a screen reader announces it", async ({ page }) => {
    test.setTimeout(180_000);
    await resetTarget("xss-cookie-theft");
    await projector(page);
    await openGuide(page, "/v/xss-cookie-theft?step=2");
    await step(page);
    await page.locator("[data-stage-bot]").evaluate((el) => {
      const w = window as unknown as { botAtShow: string[] };
      w.botAtShow = [];
      new MutationObserver(() => {
        if (!(el as HTMLElement).hidden) w.botAtShow.push(el.textContent ?? "");
      }).observe(el, { attributes: true, attributeFilter: ["hidden"] });
    });
    await next(page).click();
    await expect(page.locator("[data-stage-bot]")).toHaveText(`${VICTIM_ACTIONS["admin-reads-support"].label}…`);
    expect(await page.evaluate(() => (window as unknown as { botAtShow: string[] }).botAtShow), "empty when it appears").toEqual([""]);
    // The two regions say different things: the step's live line is not replaced by the bot's label.
    await expect(page.locator("[data-guide-live]")).toHaveText(/^Step 2 of \d+\. /);
    await expect(page.locator("[data-guide-live]")).not.toContainText(VICTIM_ACTIONS["admin-reads-support"].label);
    await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 60_000 });
  });

  test("a hidden tab does not fail a terminal step: the wait starts when the tab is shown", async ({ page }) => {
    test.setTimeout(120_000);
    await resetTarget("path-traversal");
    await clearLine();
    await projector(page);
    await openGuide(page);
    await oneClient();
    const command = ((await page.locator("[data-deck] figure.cmd code").nth(2).textContent()) ?? "").replace(/\n+$/, "");
    await step(page);
    await step(page);
    const setVisibility = (state: "hidden" | "visible") =>
      page.evaluate((s) => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => s });
        document.dispatchEvent(new Event("visibilitychange"));
      }, state);
    await setVisibility("hidden");
    await expect(page.locator("iframe[data-terminal]")).toHaveAttribute("src", "about:blank");
    // The terminal's page is held back (a tab nobody looks at loads slowly or not at all) until the tab is shown.
    const held: (() => Promise<void>)[] = [];
    await page.route(
      (url) => url.href.startsWith(ORIGINS.terminal),
      (route) => {
        held.push(() => route.continue());
      },
    );
    await next(page).click();
    // Longer than the 5 s the step waits for the terminal: a hidden tab has no terminal to wait for yet.
    await page.waitForTimeout(7_000);
    await expect(stateOf(page)).toHaveText("Running…");
    await setVisibility("visible");
    await page.unroute((url) => url.href.startsWith(ORIGINS.terminal));
    await Promise.all(held.map((go) => go()));
    held.length = 0;
    await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 60_000 });
    await expect(stateOf(page)).toHaveText("Done");
    await expect.poll(() => shown(command), { timeout: 20_000 }).toBe(1);
    await clearLine();
  });

  test("a step in the same view only updates the narration", async ({ page }) => {
    test.setTimeout(120_000);
    await resetTarget("sqli-auth-bypass");
    await projector(page);
    await openGuide(page, "/v/sqli-auth-bypass?step=2");
    await recordStage(page);
    await step(page);
    await step(page);
    await expect(count(page)).toHaveText(`Step 2 / ${(await page.locator("li[data-guide-step]").count()) + (await closingOf(page))}`);
    expect((await record(page)).transitions).toEqual([]);
    await expect(page.locator("#guide")).toHaveAttribute("data-stage-view", "victim");
  });

  test("a victim-bot step shows the run's label and no pointer", async ({ page }) => {
    test.setTimeout(180_000);
    await resetTarget("xss-cookie-theft");
    await projector(page);
    await openGuide(page, "/v/xss-cookie-theft?step=2");
    await step(page);
    await expect(stateOf(page)).toHaveText("Done");
    await expect(page.locator("li[data-guide-step]").nth(1)).toHaveAttribute("data-where", "victim-bot");
    const bot = page.locator("[data-stage-bot]");
    await expect(bot).toBeHidden();
    await next(page).click();
    await expect(bot).toBeVisible();
    await expect(bot).toHaveText(`${VICTIM_ACTIONS["admin-reads-support"].label}…`);
    await expect(bot).toHaveAttribute("role", "status");
    await expect(page.locator("[data-guide-pointer]")).toBeHidden();
    await expect(page.locator("#guide")).toHaveAttribute("data-stage-view", "victim");
    await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 60_000 });
    await expect(stateOf(page)).toHaveText("Done");
    await expect(bot).toBeHidden();
  });

  test("the terminal stays hidden until the first attacker step, and a lesson without one never shows it", async ({ page }) => {
    // About 40 lessons have no terminal step: each is reset and walked to its end (the five LLM lessons wait on the model).
    test.setTimeout(2_700_000);
    await resetTarget("sqli-auth-bypass");
    await projector(page);
    await openGuide(page, "/v/sqli-auth-bypass?step=2");
    await recordStage(page);
    await step(page);
    await step(page);
    await expect(page.locator(".pane-attacker")).toHaveAttribute("inert", "");
    expect((await record(page)).attackerShown).toBe(false);
    // The stage runs the attack only, so a lesson whose attack has no terminal step never shows it.
    const none = GUIDED.filter((v) => !attackSteps(v).some((s) => s.where === "attacker-terminal"));
    test.skip(none.length === 0, "every lesson's attack has a terminal step today");
    // The walks check which view is shown, not the pace: under reduced motion the text appears at once.
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const v of none) {
      await resetTarget(v.meta.id);
      await openGuide(page, `/v/${v.meta.id}?step=2`);
      await recordStage(page);
      for (let i = 0; i < attackSteps(v).length; i++) await step(page);
      const rec = await record(page);
      expect(rec.attackerShown, v.meta.id).toBe(false);
      expect(rec.transitions, v.meta.id).toEqual([]);
    }
  });

  test("Esc while the terminal is typing: no further key and no Enter", async ({ page }) => {
    test.setTimeout(120_000);
    await resetTarget("path-traversal");
    await clearLine();
    await projector(page);
    await openGuide(page);
    const command = ((await page.locator("[data-deck] figure.cmd code").nth(2).textContent()) ?? "").replace(/\n+$/, "");
    expect(command).toContain("curl");
    await oneClient();
    await step(page);
    await step(page);
    await next(page).click();
    await expect.poll(async () => strictPrefix(await pane(), command), { timeout: 20_000, intervals: [50] }).not.toBeNull();
    await page.keyboard.press("Escape");
    await expect(page.locator("#guide")).toBeHidden();
    // The stopped run clears what it had typed (keys.py: C-e, C-u), so nothing waits on the line for a later Enter.
    await expect.poll(async () => strictPrefix(await pane(), command), { timeout: 5_000, intervals: [100] }).toBeNull();
    await page.waitForTimeout(2000);
    const later = await pane();
    expect(strictPrefix(later, command), "no further key").toBeNull();
    expect(later).not.toMatch(/root:x:0:0/);
    await clearLine();
  });


  /** The xterm's own cols × rows in a page's terminal frame (ttyd keeps its Terminal at window.term). */
  async function xterm(p: Page): Promise<{ cols: number; rows: number } | null> {
    const frame = p.frames().find((f) => f.url().startsWith(ORIGINS.terminal));
    if (!frame) return null;
    return frame
      .evaluate(() => {
        const t = (window as unknown as { term?: { cols: number; rows: number } }).term;
        return t ? { cols: t.cols, rows: t.rows } : null;
      })
      .catch(() => null);
  }
  const tmux = async (...args: string[]) => (await compose("exec", "-T", "attacker", "tmux", ...args)).stdout.trim();

  // The owner's bug: with tmux's window-size smallest, any smaller terminal open elsewhere (a second
  // tab, a phone, a test browser) shrank the presenter's window to part of its pane, with tmux's edge
  // line. Each case opens such a smaller terminal first, then checks the presenter's terminal.
  for (const [w, h] of [[1280, 800], [1920, 1080]] as const) {
    for (const where of ["projector", "stage"] as const) {
      test(`the terminal fills its pane at ${w}×${h} (${where}), even with a smaller terminal open elsewhere`, async ({ page, context }) => {
        test.setTimeout(150_000);
        const other = await context.newPage();
        await other.setViewportSize({ width: 900, height: 600 });
        await other.goto("/v/path-traversal?step=2");
        await expect.poll(() => xterm(other), { timeout: 20_000 }).not.toBeNull();
        const small = (await xterm(other))!;
        await page.setViewportSize({ width: w, height: h });
        await projector(page);
        if (where === "stage") {
          await resetTarget("path-traversal");
          await clearLine();
          await openGuide(page);
          await step(page);
          await step(page);
          await next(page).click();
          await expect(page.locator("#guide")).toHaveAttribute("data-stage-view", "attacker");
        } else {
          await page.goto(LESSON);
          await expect(page.locator("html")).toHaveAttribute("data-lesson-bar", "split");
        }
        await expect.poll(() => xterm(page), { timeout: 20_000 }).not.toBeNull();
        const big = (await xterm(page))!;
        expect(big.cols > small.cols || big.rows > small.rows, `this terminal ${JSON.stringify(big)} is larger than the other tab's ${JSON.stringify(small)}`).toBe(true);
        // This page's client is attached at its xterm's size, and the window covers it: nothing outside the window is drawn.
        await expect.poll(async () => (await tmux("list-clients", "-F", "#{client_width}x#{client_height}")).split("\n"), { timeout: 5_000 }).toContain(`${big.cols}x${big.rows}`);
        const [ww, wh] = (await tmux("display", "-p", "-t", "=attack:", "#{window_width}x#{window_height}")).split("x").map(Number);
        expect(ww, `window ${ww}x${wh} is as wide as this terminal ${big.cols}`).toBeGreaterThanOrEqual(big.cols);
        expect(wh, `window ${ww}x${wh} is as tall as this terminal ${big.rows}`).toBeGreaterThanOrEqual(big.rows);
        // With this page and the smaller one attached, tmux's window is the larger page's size, no more and no less.
        await expect
          .poll(async () => (await tmux("list-clients", "-F", "#{client_width}x#{client_height}")).split("\n").filter((l) => l !== "").length, { timeout: 10_000, message: "exactly two tmux clients" })
          .toBe(2);
        const want = `${Math.max(big.cols, small.cols)}x${Math.max(big.rows, small.rows)}`;
        await expect.poll(() => tmux("display", "-p", "-t", "=attack:", "#{window_width}x#{window_height}"), { timeout: 10_000, message: `the window equals the larger terminal ${want}` }).toBe(want);
        if (where === "stage") await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 60_000 });
        await other.close();
        if (where === "stage") await clearLine();
      });
    }
  }

  test("a presenter tab that is hidden lets go of the terminal, and takes it back when shown", async ({ page }) => {
    await projector(page);
    await page.goto(LESSON);
    const term = page.locator("iframe[data-terminal]");
    const src = await term.getAttribute("data-src");
    await expect(term).toHaveAttribute("src", src!);
    const setVisibility = (state: "hidden" | "visible") =>
      page.evaluate((s) => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => s });
        document.dispatchEvent(new Event("visibilitychange"));
      }, state);
    await setVisibility("hidden");
    await expect(term).toHaveAttribute("src", "about:blank");
    await setVisibility("visible");
    await expect(term).toHaveAttribute("src", src!);
    // Victim only keeps it disconnected: showing the tab again doesn't connect it behind the viewer's choice.
    await page.locator('button[data-layout="victim"]').click();
    await expect(term).toHaveAttribute("src", "about:blank");
    await setVisibility("hidden");
    await setVisibility("visible");
    await expect(term).toHaveAttribute("src", "about:blank");
    await page.locator('button[data-layout="both"]').click();
    await expect(term).toHaveAttribute("src", src!);
  });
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
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 1 / 5");
  await expect(live).toHaveText("Step 1 of 5. Vulnerable. First the page as staff use it. Open the travel policy:");
  await expect(stateOf(page)).toHaveText("Done");
  await page.route("**/api/terminal/send", (r) => r.fulfill({ status: 502, body: "{}" }));
  await step(page);
  await step(page);
  await expect(live).toHaveText(/^Step 3: Not sent/);
  await menuItem(page, "exit");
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
    // Closing the stage stops a type run before its Enter: that request is not a second Send.
    if ((r.request().postDataJSON() as { stop?: boolean } | null)?.stop === true) {
      await r.fulfill({ status: 204, body: "" });
      return;
    }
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

/** `steps` is the attack's step count; the count adds the closing slides (the fix, and the recap when there is one). */
async function expectReopensClean(page: Page, steps: number): Promise<void> {
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("[data-guide-intro]")).toBeVisible();
  await expect(page.locator("[data-guide-count]")).toHaveText(`Step 0 / ${steps + (await closingOf(page))}`);
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true");
  await expect(page.locator("[data-guide-fix]")).toBeHidden();
  await expect(page.locator("[data-guide-summary]")).toBeHidden();
  expect(await page.locator("[data-guide-state]").evaluateAll((ls) => ls.map((l) => l.textContent))).toEqual(Array.from({ length: steps }, () => ""));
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
  await menuItem(page, "exit");
  send.release();
  await page.waitForTimeout(2500);
  await expectClosedClean(page, before);
  expect(send.count()).toBe(1);
  await expect(page.locator("[data-victim-address]")).toHaveText(address!);
  await expectReopensClean(page, 3);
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
  // The attack (two links, then the Send), then the fix slide.
  for (let i = 0; i < 3; i++) await step(page);
  await page.unrouteAll();
  await next(page).click();
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 4 / 5");
  // The replay from the fix slide runs the attack's steps 1 to 3; step 3 is the Send: exit while it is held.
  const send = await holdSend(page);
  await menuItem(page, "replay");
  await page.locator("[data-reset-yes]").click();
  await send.caught;
  await page.keyboard.press("Escape");
  send.release();
  await page.waitForTimeout(3000);
  await expectClosedClean(page, before);
  // Steps 1 and 2 ran again, nothing after the held Send did, and Naive and Fixed never: the frame stays
  // on step 2's Vulnerable link.
  await expect(page.locator("[data-victim-address]")).toHaveText(/\/vulnerable\/hr\/policies\?doc=\.\.\/\.\.\/\.\.\/\.\.\/etc\/passwd$/);
  await expect(page.locator(".victim-panel")).toHaveAttribute("data-current-mode", "vulnerable");
  expect(send.count()).toBe(1);
  await expectReopensClean(page, 3);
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
  // The trace strip is off the stage: the bar's menu button is the other control in view.
  await page.locator("button[data-stage-menu]").focus();
  send.release();
  await expect(stateOf(page)).toHaveText("Done");
  await expect(page.locator("button[data-stage-menu]")).toBeFocused();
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

test("a Reset names its page's still id, so the server clears this tab's stills only", async ({ page }) => {
  await projector(page);
  await openGuide(page);
  const stills: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/snapshot") && r.method() === "POST") stills.push((r.postDataJSON() as { page: string }).page);
  });
  await step(page); // a victim step: its still is posted under this page's id
  await expect.poll(() => stills.length).toBeGreaterThan(0);
  const resets: { page?: string }[] = [];
  await page.route("**/api/reset", async (r) => {
    resets.push(r.request().postDataJSON() as { page?: string });
    await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ restarted: [] }) });
  });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("r");
  await page.locator("[data-reset-yes]").click();
  await expect(page.locator("[data-reset-status]")).toHaveText(/Reset done/);
  expect(resets.map((b) => b.page)).toEqual([stills[0]]);
  expect(new Set(stills).size, "one id per page load").toBe(1);
});

test("Reset and replay while a reset already runs says so and queues nothing", async ({ page }) => {
  await projector(page);
  await openGuide(page);
  await step(page);
  // A reset from R (the panel's Reset button is off the stage), held open at the presenter.
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route("**/api/reset", async (r) => {
    await gate;
    await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ restarted: [] }) });
  });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("r");
  await page.locator("[data-reset-yes]").click();
  await menuItem(page, "replay");
  await expect(stateOf(page)).toHaveText("Already resetting. Press Reset and replay again when it has finished.");
  await expect(page.locator("[data-reset-confirm]")).toBeHidden();
  release();
  await expect(page.locator("[data-reset-status]")).toHaveText(/Reset done/);
  // The reset's end started no replay: the view stays on step 1, now to do again.
  await page.waitForTimeout(1000);
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 1 / 5");
  await expect(stateOf(page)).toHaveText("");
});

test("Back undoes nothing: Next onto a done step shows it without running it again", async ({ page }) => {
  await projector(page);
  await openGuide(page);
  await step(page);
  await step(page);
  const sends: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/terminal/send") && !isClear(r)) sends.push(r.method());
  });
  await step(page); // the curl
  await expect(stateOf(page)).toHaveText("Done");
  await page.locator("button[data-guide-back]").click();
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 2 / 5");
  await next(page).click();
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 3 / 5");
  await expect(stateOf(page)).toHaveText("Done");
  await page.waitForTimeout(500);
  expect(sends).toEqual(["POST"]);
});

// ---- Back shows the step as it was (stills.ts, snapshot.ts) ---------------------------------------

const SHOTS = new URL("../../.superpowers/sdd/2026-11-29-guided-stage/", import.meta.url).pathname;
const victimTag = (page: Page) => page.locator(".pane-victim [data-still-tag]");
const terminalTag = (page: Page) => page.locator(".pane-attacker [data-still-tag]");
const stillFrame = (page: Page) => page.locator("iframe[data-still-frame]");
/** A still's id is served to a same-origin frame only: the test asks as one would. */
const snapshotStatus = async (src: string) => (await fetch(`${ORIGINS.presenter}${src}`, { headers: { "sec-fetch-site": "same-origin", "sec-fetch-dest": "iframe", "sec-fetch-mode": "navigate" } })).status;

/**
 * A "ran:" message from anywhere but the live target page (whose own CSP decides about the XSS there)
 * lands in window.stillRan: a still that ran a script would post it from an opaque origin ("null").
 */
async function watchOpaqueMessages(page: Page): Promise<void> {
  await page.addInitScript((live) => {
    const w = window as unknown as { stillRan: string[] };
    w.stillRan = [];
    window.addEventListener("message", (e) => {
      if (String(e.data).startsWith("ran:") && e.origin !== live) w.stillRan.push(`${e.origin} ${String(e.data)}`);
    });
  }, ORIGINS.intranet);
}
/** The route's real answer with another body (its own headers, CSP included, minus a stale length). */
async function fulfillWith(route: Route, body: (text: string) => string, extra: Record<string, string> = {}): Promise<Record<string, string>> {
  // route.fetch() replays the request without the browser's Fetch Metadata; `extra` puts back what the route needs.
  const res = await route.fetch({ headers: { ...route.request().headers(), ...extra } });
  const headers = res.headers();
  delete headers["content-length"];
  await route.fulfill({ status: res.status(), headers, body: body(await res.text()) });
  return headers;
}
const stillRan = (page: Page) => page.evaluate(() => (window as unknown as { stillRan: string[] }).stillRan);
/** The slide transition has ended (for a screenshot of the still, not of its fade). */
async function settled(page: Page): Promise<void> {
  await expect(page.locator("html")).not.toHaveAttribute("data-stage-transition", /.*/);
  await page.waitForTimeout(400);
}

test("Back shows each step as it was, with its tag: the terminal's text and the Victim page; Next on the newest returns to live", async ({ page }) => {
  test.setTimeout(240_000);
  await resetTarget("path-traversal");
  await clearLine();
  await projector(page);
  await openGuide(page);
  const addresses: string[] = [];
  const sends: string[] = [];
  page.on("request", (r) => {
    if ((r.url().endsWith("/api/terminal/send") && !isClear(r)) || r.url().endsWith("/api/victim/run")) sends.push(r.url());
  });
  // Victim, victim, terminal: the attack; on its newest step the view is live.
  for (let i = 0; i < 3; i++) {
    await step(page);
    await expect(stateOf(page), `step ${i + 1}`).toHaveText("Done");
    addresses.push((await page.locator("[data-victim-address]").textContent()) ?? "");
  }
  await expect(terminalTag(page)).toBeHidden();
  await expect(page.locator(".victim-panel")).not.toHaveAttribute("data-still", /.*/);
  const liveSrc = await page.locator("iframe[data-victim]").getAttribute("src");
  // Then the fix slide: static, no still on it.
  await next(page).click();
  await expect(count(page)).toHaveText("Step 4 / 5");
  await expect(page.locator("#guide")).toHaveAttribute("data-stage-view", "fix");
  await expect(page.locator("[data-still-terminal]")).toBeHidden();
  await expect(stillFrame(page)).toBeHidden();

  // Back from the fix onto the last attack step, the terminal: its text as it was, in the terminal's look, tagged.
  await page.locator("button[data-guide-back]").click();
  await expect(count(page)).toHaveText("Step 3 / 5");
  await expect(page.locator("[data-still-terminal]")).toBeVisible();
  await expect(terminalTag(page)).toBeVisible();
  await expect(terminalTag(page)).toHaveText("As it was");
  await expect(page.locator("[data-still-terminal] pre")).toContainText("root:x:0:0:root");
  // Only spans of the parser's own classes, with text in them, and a highlight's one mark.
  const kinds = await page.locator("[data-still-terminal] pre *").evaluateAll((els) => [...new Set(els.map((e) => `${e.tagName}${e.className === "" ? "" : `.${e.className.split(" ").every((c: string) => /^ansi-[a-z0-9-]+$/.test(c)) ? "ansi" : e.className}`}`))]);
  expect(kinds.every((k) => k === "SPAN" || k === "SPAN.ansi" || k === "MARK.stage-term-mark")).toBe(true);
  await expect(page.locator("iframe[data-terminal]")).toHaveAttribute("src", /./);
  await settled(page);
  await page.screenshot({ path: `${SHOTS}task-8b-still-terminal-1280x800.png` });

  // Back onto step 2: the Victim page as it was (the /etc/passwd page), tagged, its address too.
  await page.locator("button[data-guide-back]").click();
  await expect(count(page)).toHaveText("Step 2 / 5");
  await expect(page.locator("[data-still-terminal]")).toBeHidden();
  await expect(stillFrame(page)).toBeVisible();
  await expect(stillFrame(page)).toHaveAttribute("src", /^\/api\/snapshot\/[A-Za-z0-9_-]{32}$/);
  await expect(stillFrame(page)).toHaveAttribute("sandbox", "");
  await expect(victimTag(page)).toBeVisible();
  await expect(victimTag(page)).toHaveText("As it was");
  await expect(page.frameLocator("iframe[data-still-frame]").locator("body")).toContainText("root:x:0:0:root");
  await expect(page.locator("[data-victim-address]")).toHaveText(addresses[1]!);
  expect(await page.locator("iframe[data-victim]").getAttribute("src"), "the live frame is untouched").toBe(liveSrc);
  await settled(page);
  await page.screenshot({ path: `${SHOTS}task-8b-still-victim-1280x800.png` });

  // Back onto step 1, then Next: each still in turn, the last step's too; Next onto the fix shows no still.
  await page.locator("button[data-guide-back]").click();
  await expect(count(page)).toHaveText("Step 1 / 5");
  await expect(page.frameLocator("iframe[data-still-frame]").locator("body")).toContainText(/travel/i);
  await expect(page.locator("[data-victim-address]")).toHaveText(addresses[0]!);
  await next(page).click();
  await expect(count(page)).toHaveText("Step 2 / 5");
  await expect(page.frameLocator("iframe[data-still-frame]").locator("body")).toContainText("root:x:0:0:root");
  await next(page).click();
  await expect(count(page)).toHaveText("Step 3 / 5");
  await expect(terminalTag(page)).toBeVisible();
  await next(page).click();
  await expect(count(page)).toHaveText("Step 4 / 5");
  await expect(stillFrame(page)).toBeHidden();
  await expect(victimTag(page)).toBeHidden();
  await expect(terminalTag(page)).toBeHidden();
  await expect(page.locator(".victim-panel")).not.toHaveAttribute("data-still", /.*/);
  await expect(page.locator("[data-guide-fix]")).toBeVisible();
  // The live page is still the attack's last one: nothing ran again, and nothing in Naive or Fixed.
  await expect(page.locator("[data-victim-address]")).toHaveText(addresses[2]!);
  expect(await page.locator("iframe[data-victim]").getAttribute("src")).toBe(liveSrc);
  expect(sends.filter((u) => u.endsWith("/api/terminal/send")), "nothing ran again").toHaveLength(1);
  await clearLine();
});

test("a still never runs a script: frame.js leaves an XSS out, and the still's CSP sandbox stops one that got through", async ({ page }) => {
  test.setTimeout(180_000);
  await resetTarget("path-traversal");
  await watchOpaqueMessages(page);
  const MARKER = "XSS-MARKER-TEXT";
  const hostile =
    `<div id="xss">${MARKER}<img src="x" onerror="parent.postMessage('ran:img','*')">` +
    `<script>parent.postMessage('ran:script','*')</script>` +
    `<a href="javascript:parent.postMessage('ran:link','*')">link</a>` +
    `<div onmouseover="parent.postMessage('ran:hover','*')" style="width:200px;height:50px">hover</div>` +
    `<iframe src="${ORIGINS.collector}/"></iframe><object data="x"></object>` +
    `<input type="hidden" name="csrf" value="hunter2"><input class="masked" name="pin" value="hunter2"></div>`;
  // The travel policy's page, as an XSS would have left it.
  await page.route((u) => u.href.includes("doc=travel-policy.txt"), async (route) => {
    await fulfillWith(route, (text) => text.replace("</body>", `${hostile}</body>`));
  });
  await projector(page);
  await openGuide(page);
  await step(page);
  await step(page);
  await page.locator("button[data-guide-back]").click();
  await expect(count(page)).toHaveText("Step 1 / 5");
  await expect(victimTag(page)).toBeVisible();
  const still = page.frameLocator("iframe[data-still-frame]");
  await expect(still.locator("body")).toContainText(MARKER);
  // Stripped in the stored copy: the markup the presenter serves has none of it.
  const src = (await stillFrame(page).getAttribute("src"))!;
  const served = await (await fetch(`${ORIGINS.presenter}${src}`, { headers: { "sec-fetch-site": "same-origin", "sec-fetch-dest": "iframe" } })).text();
  expect(served).toContain(MARKER);
  for (const gone of [/<script/i, /onerror|onmouseover|onclick/i, /javascript:/i, /<iframe/i, /<object/i, /<img/i, /hunter2/, /href=|src=/i]) expect(served, String(gone)).not.toMatch(gone);
  // The stage's shield (a real person can't hover a still) is lifted so the mouse reaches the still, as a hostile hover would.
  await page.evaluate(() => document.querySelector<HTMLElement>("[data-stage-shield]")!.style.setProperty("display", "none"));
  await stillFrame(page).hover();
  await page.mouse.move(200, 300);
  await page.waitForTimeout(800);
  expect(await stillRan(page)).toEqual([]);

  // Defence in depth: the same served document with a script in it anyway (as if the checks missed
  // it) runs nothing, because the presenter serves it with CSP sandbox into an iframe sandbox="".
  let headers: Record<string, string> = {};
  await page.route("**/api/snapshot/*", async (route) => {
    headers = await fulfillWith(
      route,
      () => `<!doctype html><html><head><script>parent.postMessage('ran:csp-script','*')</script></head><body onload="parent.postMessage('ran:onload','*')">${MARKER}-INJECTED<img src="data:," onerror="parent.postMessage('ran:csp-img','*')"><svg onload="parent.postMessage('ran:svg','*')"></svg></body></html>`,
      { "sec-fetch-site": "same-origin", "sec-fetch-dest": "iframe", "sec-fetch-mode": "navigate" },
    );
  });
  await next(page).click();
  await expect(count(page)).toHaveText("Step 2 / 5");
  await page.locator("button[data-guide-back]").click();
  await expect(count(page)).toHaveText("Step 1 / 5");
  await expect(still.locator("body")).toContainText(`${MARKER}-INJECTED`);
  expect(headers["content-security-policy"]).toBe("sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'");
  await page.waitForTimeout(1000);
  expect(await stillRan(page)).toEqual([]);
});

test("a still shows what was typed into a field as it was, and a masked field only as bullets", async ({ page }) => {
  test.setTimeout(180_000);
  await resetTarget("sqli-auth-bypass");
  await projector(page);
  await openGuide(page, "/v/sqli-auth-bypass?step=2");
  // Something already in the masked password field when step 1 types the username (not submitted).
  const shop = page.frames().find((f) => f.url().startsWith(ORIGINS.shop))!;
  await shop.locator('input[name="secret"]').fill("hunter2");
  await step(page); // the username, typed, not submitted
  await step(page); // the password, and Sign in
  await expect(page.locator("[data-victim-address]")).toHaveText(/\/admin$/);
  await page.locator("button[data-guide-back]").click();
  await expect(count(page)).toHaveText("Step 1 / 6");
  await expect(victimTag(page)).toBeVisible();
  const still = page.frameLocator("iframe[data-still-frame]");
  await expect(still.getByLabel("Customer name")).toHaveValue("admin' -- -");
  await expect(still.getByLabel("Password")).toHaveValue("•••••••");
  const src = (await stillFrame(page).getAttribute("src"))!;
  const served = await (await fetch(`${ORIGINS.presenter}${src}`, { headers: { "sec-fetch-site": "same-origin", "sec-fetch-dest": "iframe" } })).text();
  expect(served).toContain('value="admin\' -- -"');
  expect(served).not.toContain("hunter2");
});

test("/api/snapshot refuses a cross-origin page; a still's id can't be guessed; Reset forgets every still", async ({ page }) => {
  test.setTimeout(300_000);
  await resetTarget("path-traversal");
  await clearLine();
  await projector(page);
  await openGuide(page);
  for (let i = 0; i < 3; i++) await step(page);
  await page.locator("button[data-guide-back]").click();
  await expect(count(page)).toHaveText("Step 2 / 5");
  await expect(victimTag(page)).toBeVisible();
  const src = (await stillFrame(page).getAttribute("src"))!;
  expect(await snapshotStatus(src)).toBe(200);
  // A target page (same site, another origin) can neither store nor read a still.
  const fromTarget = page.frames().find((f) => f.url().startsWith(ORIGINS.intranet))!;
  const tried = await fromTarget.evaluate(async ({ presenter, path }) => {
    const store = await fetch(`${presenter}/api/snapshot`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ variant: "path-traversal", step: 0, html: "<html><head></head><body></body></html>" }) }).then((r) => r.status, () => "blocked");
    const read = await fetch(`${presenter}${path}`, { mode: "no-cors" }).then((r) => `${r.type}:${r.status}`, () => "blocked");
    return { store, read };
  }, { presenter: ORIGINS.presenter, path: src });
  expect(tried.store === 403 || tried.store === "blocked").toBe(true);
  expect(tried.read, "an opaque answer at most, never the still").not.toMatch(/^(basic|cors):200$/);
  expect(await snapshotStatus(`/api/snapshot/${"A".repeat(32)}`)).toBe(404);
  expect(await (await fetch(`${ORIGINS.presenter}${src}`)).status, "no Fetch Metadata, no still").toBe(403);
  // Reset (and replay to here): the old still is gone, and the replayed step 1 has a new one.
  await menuItem(page, "replay");
  await page.locator("[data-reset-yes]").click();
  await expect(page.locator("[data-victim-address]")).toHaveText(/doc=travel-policy\.txt$/, { timeout: 90_000 });
  await expect(count(page)).toHaveText("Step 2 / 5", { timeout: 30_000 });
  expect(await snapshotStatus(src)).toBe(404);
  await expect(victimTag(page)).toBeHidden();
  await expect(stillFrame(page)).toBeHidden();
  await clearLine();
});

test("a hand-picked mode is switched back before a step of another section", async ({ page }) => {
  await projector(page);
  await openGuide(page);
  await step(page); // a Vulnerable link
  // The mode switch is off the stage: 3 picks Fixed by hand.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("3");
  await expect(page.locator(".victim-panel")).toHaveAttribute("data-current-mode", "fixed");
  await step(page); // the next Vulnerable link: the guide switches back first
  await expect(page.locator('[data-switch] a[data-mode="vulnerable"]')).toHaveAttribute("aria-current", "true");
  await expect(page.locator("[data-victim-address]")).toHaveText(/\/vulnerable\/hr\/policies\?doc=\.\.\/\.\.\/\.\.\/\.\.\/etc\/passwd$/);
});

// ---- one lesson per category, walked at both stage sizes ------------------------------------------

const pane = async () => (await compose("exec", "-T", "attacker", "tmux", "capture-pane", "-p", "-J", "-S", "-200", "-t", "=attack:")).stdout;
/** Empties the prompt line, the screen and the scrollback, so `shown` counts only what comes next. */
async function clearLine(): Promise<void> {
  await compose("exec", "-T", "attacker", "tmux", "send-keys", "-t", "=attack:", "C-u", "C-l");
  await new Promise((r) => setTimeout(r, 300));
  await compose("exec", "-T", "attacker", "tmux", "clear-history", "-t", "=attack:");
}
/**
 * Waits until exactly one client is attached to the shared tmux window. A second one (a page another
 * test left to close) makes tmux redraw the screen, which can print the command line twice.
 */
async function oneClient(): Promise<void> {
  await expect
    .poll(async () => (await compose("exec", "-T", "attacker", "tmux", "list-clients")).stdout.trim().split("\n").filter((l) => l !== "").length, { timeout: 20_000, message: "one tmux client" })
    .toBe(1);
}
/** How often the terminal shows a command (its first 60 characters). */
const shown = async (command: string) => (await pane()).split(command.slice(0, 60)).length - 1;

interface Proof {
  /** Reset the lesson's target before this step (the lesson says to: a bot run needs a fresh session). */
  resetFirst?: true;
  address?: RegExp;
  frame?: RegExp;
  terminal?: true;
  /** The terminal's output after the command ran. */
  output?: RegExp;
}

const WALKS: { category: string; lesson: string; steps: Proof[] }[] = [
  { category: "A01", lesson: "path-traversal", steps: [{ address: /doc=travel-policy\.txt$/ }, { frame: /root:x:0:0/ }, { terminal: true, output: /root:x:0:0:root/ }] },
  { category: "A03", lesson: "sqli-auth-bypass", steps: [{}, { frame: /Welcome back, admin/, address: /\/admin$/ }, { terminal: true }, { terminal: true }] },
  // The attacker's page plants the id, the bot signs Henrik in, the attacker's browser opens the directory as him.
  { category: "A07", lesson: "session-fixation", steps: [{ address: /\/sso\/login/ }, {}, { frame: /Signed in as henrik\.dahl/ }] },
  { category: "A10", lesson: "ssrf-gopher-redis", steps: [{}, {}, { terminal: true, output: /_GET%20ops%3Adeploy-token%0D%0A/ }, { frame: /DEMO-DEPLOY-TOKEN-NOT-REAL/ }, { terminal: true }, { frame: /\+OK/ }, { frame: /Nordvik has a new bank account/, address: /\/login$/ }] },
  // Its payloads end pieces in ";", which tmux once swallowed when the stage typed key by key (keys.py send_keys).
  { category: "A06", lesson: "shellshock-cgi", steps: [{ terminal: true, output: /bash 4\.3\.0/ }, { frame: /GNU bash 4\.3\.0/ }, { terminal: true, output: /uid=33\(www-data\)/ }, { terminal: true, output: /payroll-2021-11\.zip/ }] },
];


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
      await page.getByRole("button", { name: "Guided presentation" }).click();
      // The stage holds the attack only (the Demo's Vulnerable part), and counts the closing slides after it:
      // the fix, and the recap when the lesson has its summary.
      const attack = await page.locator("li[data-guide-step]").count();
      expect(attack, "the walk proves every attack step").toBe(walk.steps.length);
      const closing = await closingOf(page);
      const total = attack + closing;
      const fixAt = attack + 1;
      // A second Send would be a second request to the presenter; a page of Naive or Fixed would be a part the stage doesn't run.
      const sends: string[] = [];
      const otherModes: string[] = [];
      page.on("request", (r) => {
        if (r.url().endsWith("/api/terminal/send") && (r.postDataJSON() as { stop?: boolean } | null)?.stop !== true && !isClear(r)) sends.push(r.method());
        if (new RegExp(`/v/${walk.lesson}/(naive|fixed)(/|$)`).test(r.url()) || /"mode":"(naive|fixed)"/.test(r.postData() ?? "")) otherModes.push(r.url());
      });
      let lastCommand = "";
      for (const [i, proof] of walk.steps.entries()) {
        if (proof.resetFirst) await resetTarget(walk.lesson);
        if (proof.terminal) await oneClient();
        await step(page);
        const li = page.locator("li[data-guide-step]:not([hidden])");
        await expect(page.locator("[data-guide-count]")).toHaveText(`Step ${i + 1} / ${total}`);
        await expect(stateOf(page), `step ${i + 1}`).toHaveText("Done");
        const where = (await li.getAttribute("data-where"))!;
        // One view at a time: the terminal only for a terminal step.
        await expect(page.locator("#guide")).toHaveAttribute("data-stage-view", where === "attacker-terminal" ? "attacker" : "victim");
        await expect(page.locator(where === "attacker-terminal" ? ".pane-victim" : ".pane-attacker")).toBeHidden();
        if (proof.address) await expect(page.locator("[data-victim-address]")).toHaveText(proof.address, { timeout: 10_000 });
        if (proof.frame) await expect(page.frameLocator("iframe[data-victim]").locator("body")).toContainText(proof.frame, { timeout: 10_000 });
        if (proof.terminal) {
          lastCommand = (await li.locator("figure.cmd code").textContent()) ?? "";
          await expect.poll(() => shown(lastCommand), { timeout: 20_000 }).toBe(1);
          if (proof.output) await expect.poll(pane, { timeout: 20_000 }).toMatch(proof.output);
          await clearLine();
        }
        // The pointer rests in the step's spot: beside the page's field or on its button, in the Victim pane below the
        // address bar, or in the terminal's corner; a bot step has none.
        if (where === "victim-bot") await expect(page.locator("[data-guide-pointer]")).toBeHidden();
        else {
          const spot = where === "attacker-terminal" ? ".terminal-frame" : "iframe[data-victim]";
          const tip = (await page.locator("[data-guide-pointer]").boundingBox())!;
          const area = (await page.locator(spot).boundingBox())!;
          // The element's box starts 0.4rem left of and 0.25rem above the tip.
          const pt = { x: tip.x + 6.4, y: tip.y + 4 };
          expect(pt.x >= area.x - 2 && pt.x <= area.x + area.width + 2 && pt.y >= area.y - 2 && pt.y <= area.y + area.height + 2, `step ${i + 1}: the pointer ends in ${spot}`).toBe(true);
        }
        // Geometry (the stage; the pointer comes with the stage's choreography): nothing scrolls, the
        // narration fits its column, the live view lies inside the card's box, Next is in view.
        const g = await page.evaluate(() => {
          const se = document.scrollingElement!;
          const narration = document.querySelector<HTMLElement>(".stage-narration")!;
          return { page: se.scrollHeight - se.clientHeight, narration: narration.scrollHeight - narration.clientHeight };
        });
        expect(g.page).toBeLessThanOrEqual(0);
        expect(g.narration, "the narration fits its column").toBeLessThanOrEqual(1);
        const panel = (await page.locator(".victim-panel").boundingBox())!;
        const box = (await page.locator("[data-stage-box]").boundingBox())!;
        expect(panel.x >= box.x - 1 && panel.y >= box.y - 1 && panel.x + panel.width <= box.x + box.width + 1 && panel.y + panel.height <= box.y + box.height + 1, "the live view is inside the card").toBe(true);
        await expect(next(page)).toBeInViewport();
      }
      const terminalSteps = walk.steps.filter((p) => p.terminal).length;
      expect(sends.length, "one Send per terminal step").toBe(terminalSteps);
      // The attack has ended: Next shows the fix slide, the Fix step's text and the real diff, and runs nothing.
      await next(page).click();
      await expect(count(page)).toHaveText(`Step ${fixAt} / ${total}`);
      await expect(page.locator("#guide")).toHaveAttribute("data-stage-view", "fix");
      await expect(page.locator('[data-stage-pill="fix"]')).toHaveAttribute("aria-current", "step");
      await expect(page.locator("[data-guide-fix] .guide-perspective")).toHaveText("The fix");
      await expect(page.locator("[data-guide-fix] .guide-caption")).toBeVisible();
      await expect(page.locator("[data-stage-fix-code] .diff-line.add").first()).toBeVisible();
      await expect(page.locator(".victim-panel")).toBeHidden();
      await expect(page.locator("[data-guide-pointer]")).toBeHidden();
      await expect(page.locator("li[data-guide-step]:not([hidden])")).toHaveCount(0);
      const fit = await page.evaluate(() => {
        const se = document.scrollingElement!;
        const narration = document.querySelector<HTMLElement>(".stage-narration")!;
        return { page: se.scrollHeight - se.clientHeight, narration: narration.scrollHeight - narration.clientHeight };
      });
      expect(fit.page).toBeLessThanOrEqual(0);
      expect(fit.narration, "the fix text fits its column").toBeLessThanOrEqual(1);
      // Next on the fix slide shows the recap when there is one, and Next on the last slide does nothing.
      if (closing === 2) {
        await next(page).click();
        await expect(count(page)).toHaveText(`Step ${total} / ${total}`);
        await expect(page.locator("#guide")).toHaveAttribute("data-stage-view", "summary");
        await expect(page.locator('[data-stage-pill="summary"]')).toHaveAttribute("aria-current", "step");
        await expect(page.locator("[data-guide-summary] .stage-summary-block")).toHaveCount(3);
        await expect(page.locator(".victim-panel")).toBeHidden();
      }
      // Next does nothing on the last slide, and says so (aria-disabled); → there does nothing either.
      await expect(next(page)).toHaveAttribute("aria-disabled", "true");
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(400);
      await expect(count(page)).toHaveText(`Step ${total} / ${total}`);
      if (closing === 2) {
        await page.locator("button[data-guide-back]").click();
        await expect(count(page)).toHaveText(`Step ${fixAt} / ${total}`);
        await expect(page.locator("[data-guide-fix]")).toBeVisible();
      }
      // Back from the fix is the last attack step as it was, Next the fix again.
      const lastWhere = (await page.locator("li[data-guide-step]").last().getAttribute("data-where"))!;
      await page.locator("button[data-guide-back]").click();
      await expect(count(page)).toHaveText(`Step ${attack} / ${total}`);
      await expect(stateOf(page)).toHaveText("Done");
      await expect(page.locator(lastWhere === "attacker-terminal" ? ".pane-attacker [data-still-tag]" : ".pane-victim [data-still-tag]")).toBeVisible({ timeout: 10_000 });
      await next(page).click();
      await expect(count(page)).toHaveText(`Step ${fixAt} / ${total}`);
      // Back twice: an earlier step, then Next onto the done one: no step ran twice.
      await page.locator("button[data-guide-back]").click();
      await page.locator("button[data-guide-back]").click();
      await expect(count(page)).toHaveText(`Step ${attack - 1} / ${total}`);
      await next(page).click();
      await expect(stateOf(page)).toHaveText("Done");
      await page.waitForTimeout(800);
      expect(sends.length, "no second Send").toBe(terminalSteps);
      // Nothing of Naive or Fixed ran: no page of theirs loaded, and the Victim pane stayed in Vulnerable.
      expect(otherModes, "no Naive or Fixed request").toEqual([]);
      await expect(page.locator(".victim-panel")).toHaveAttribute("data-current-mode", "vulnerable");
      if (lastCommand !== "") await clearLine();
    });
  }
}

/** Asks for Reset and replay through the menu's button or Shift+R, and checks the confirmation is on top of the stage. */
async function askReplay(page: Page, via: "menu" | "Shift+R"): Promise<void> {
  if (via === "menu") {
    await page.locator("button[data-stage-menu]").click();
    await page.locator("#stage-menu button[data-guide-replay]").click();
  } else {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press("Shift+R");
  }
  const dialog = page.locator("[data-reset-confirm]");
  await expect(dialog).toBeVisible();
  const box = (await dialog.boundingBox())!;
  const top = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("[data-reset-confirm]") !== null, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  expect(top, "the Reset confirmation is visible over the stage").toBe(true);
  await page.locator("[data-reset-yes]").click();
}

for (const via of ["menu", "Shift+R"] as const) {
test(`Reset and replay to here (${via}): path-traversal replays step 1 and lands on step 2, not run`, async ({ page }) => {
  test.setTimeout(300_000);
  await resetTarget("path-traversal"); // no reset still running from an earlier test
  await clearLine();
  await projector(page);
  await openGuide(page);
  for (let i = 0; i < 3; i++) await step(page);
  await page.locator("button[data-guide-back]").click();
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 2 / 5");
  await askReplay(page, via);
  await expect(page.locator("[data-victim-address]")).toHaveText(/doc=travel-policy\.txt$/, { timeout: 90_000 });
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 2 / 5", { timeout: 30_000 });
  await expect(stateOf(page)).toHaveText("");
  await clearLine();
});
}

for (const via of ["menu", "Shift+R"] as const) {
test(`Reset and replay to here (${via}): sqli-auth-bypass types and submits the sign-in again by itself`, async ({ page }) => {
  test.setTimeout(300_000);
  await resetTarget("sqli-auth-bypass");
  await clearLine();
  await projector(page);
  await openGuide(page, "/v/sqli-auth-bypass?step=2");
  for (let i = 0; i < 3; i++) await step(page);
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 3 / 6");
  // The reset clears the trace strip (off the stage) and the replayed sign-in puts its query back,
  // so the row from before the reset goes and a new one comes.
  const before = await page.locator("ol[data-trace] li").first().elementHandle();
  await askReplay(page, via);
  await expect.poll(() => before!.evaluate((li) => li.isConnected), { timeout: 90_000 }).toBe(false);
  // The replay ends on step 3, not run, after typing and submitting steps 1 and 2 again by itself.
  await expect.poll(async () => `${await page.locator("[data-guide-count]").textContent()}|${await stateOf(page).textContent()}`, { timeout: 90_000 }).toBe("Step 3 / 6|");
  await expect(page.locator("ol[data-trace] li").first()).toBeAttached();
  await expect(page.frameLocator("iframe[data-victim]").locator("body")).toContainText("Welcome back, admin");
  await clearLine();
});
}

test("the why sits under the status line: muted, the status line's size, the headline's serif, code as code", async ({ page }) => {
  test.setTimeout(90_000);
  await openStage(page, "/v/sqli-auth-bypass?step=2");
  await step(page);
  const shown = page.locator("li[data-guide-step]:not([hidden])");
  await expect(stateOf(page)).toHaveText("Done");
  const why = shown.locator(".guide-why");
  await expect(why).toBeVisible();
  await expect(why).toContainText("comments out the rest of the line");
  await expect(why.locator("code").first()).toHaveText("'");
  const look = await shown.evaluate((li) => {
    const css = (sel: string) => getComputedStyle(li.querySelector(sel)!);
    const state = li.querySelector("[data-guide-state]")!;
    const w = li.querySelector(".guide-why")!;
    return {
      after: state.nextElementSibling === w,
      below: w.getBoundingClientRect().top >= state.getBoundingClientRect().bottom - 1,
      size: [css(".guide-why").fontSize, css("[data-guide-state]").fontSize],
      family: [css(".guide-why").fontFamily, css(".guide-caption").fontFamily],
      color: [css(".guide-why").color, getComputedStyle(document.querySelector(".stage-lead")!).color],
    };
  });
  expect(look.after && look.below).toBe(true);
  expect(look.size[0]).toBe(look.size[1]);
  expect(look.family[0]).toBe(look.family[1]);
  // The muted token, as the intro's lead uses it.
  expect(look.color[0]).toBe(look.color[1]);
  // Readable on the narration's own background: at least 4.5:1.
  const ratio = await page.evaluate(() => {
    const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
    };
    const fg = lum(rgb(getComputedStyle(document.querySelector("li[data-guide-step]:not([hidden]) .guide-why")!).color));
    const bg = lum(rgb(getComputedStyle(document.querySelector(".stage-narration")!).backgroundColor));
    return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
  });
  expect(ratio).toBeGreaterThanOrEqual(4.5);
});

test("the stage's margin is thin: about a third of the old one at 1280 and 1920", async ({ page }) => {
  await openStage(page);
  for (const [w, h] of [[1280, 800], [1920, 1080]] as const) {
    await page.setViewportSize({ width: w, height: h });
    // The insets, not the box: the card's opening animation moves the box for a moment.
    const inset = await page.locator(".stage-card").evaluate((el) => {
      const cs = getComputedStyle(el);
      return [cs.left, cs.top, cs.right].map(parseFloat);
    });
    // About a third of the old margin, min(2.5vw, 2.5rem) (rem grows in projector mode).
    const rem = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
    const third = Math.min(0.025 * w, 2.5 * rem) / 3;
    for (const [k, px] of inset.entries()) {
      expect(px, `${w}: ${["left", "top", "right"][k]}`).toBeGreaterThanOrEqual(6);
      expect(px, `${w}: ${["left", "top", "right"][k]}`).toBeLessThanOrEqual(third + 1.5);
    }
  }
});

// ---- every lesson's guide fits sideways at both stage sizes ----------------------------------------

const GUIDED = (await loadCatalog(new URL("../../content", import.meta.url).pathname, { collector: new URL(ORIGINS.collector).host })).flatMap((c) => c.variants).filter((v) => attackSteps(v).length > 0);

for (const [w, h] of [[375, 812], [768, 1024], [1024, 768], [1280, 800], [1920, 1080]] as const) {
  test(`stage at ${w}×${h}: narration and view fit, nothing scrolls, controls are 44 px`, async ({ page }) => {
    test.setTimeout(300_000);
    await projector(page);
    const wide: string[] = [];
    // The slides that need the smallest --fit: listed in the report, so their text can be shortened.
    const atMin: string[] = [];
    for (const v of GUIDED) {
      // Projector mode's lesson bar needs the wide window: open the stage there, then take the window to the size.
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`/v/${v.meta.id}?step=2`);
      await expect(page.locator("html")).toHaveAttribute("data-lesson-bar", "split");
      await page.getByRole("button", { name: "Guided presentation" }).click();
      await expect(page.locator("#guide")).toBeVisible();
      await page.setViewportSize({ width: w, height: h });
      const layout = await page.evaluate(() => {
        const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
        const narration = box(".stage-narration");
        const view = box("[data-stage-box]");
        const panel = box(".victim-panel");
        const small: string[] = [];
        for (const b of document.querySelectorAll<HTMLElement>(".stage-bar button")) {
          const r = b.getBoundingClientRect();
          if (r.width > 0 && (r.width < 44 - 0.5 || r.height < 44 - 0.5)) small.push(`${b.className} ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
        const bar = box(".stage-bar");
        return {
          small,
          panelInBox: panel.left >= view.left - 1 && panel.right <= view.right + 1 && panel.top >= view.top - 1 && panel.bottom <= view.bottom + 1,
          above: narration.bottom <= view.top + 1,
          share: narration.height / window.innerHeight,
          barInside: bar.right <= window.innerWidth + 0.5 && bar.bottom <= window.innerHeight + 0.5,
        };
      });
      if (layout.small.length > 0) wide.push(`${v.meta.id}: controls under 44 px: ${layout.small.join(", ")}`);
      if (!layout.panelInBox) wide.push(`${v.meta.id}: the live panel is outside the view's box`);
      if (!layout.barInside) wide.push(`${v.meta.id}: the bar leaves the window`);
      if (w < 900) {
        if (!layout.above) wide.push(`${v.meta.id}: the narration is not above the view`);
        if (layout.share > 0.4 + 0.005) wide.push(`${v.meta.id}: the narration takes ${Math.round(layout.share * 100)}% of the height`);
      }
      // Each step card as the guide shows it: the item visible, its figure in its slot (one at a time);
      // then the fix slide (i = the attack's length): its text, and the diff in the right-hand box.
      const n = attackSteps(v).length;
      for (let i = -1; i <= n; i++) {
        const g = await page.evaluate(async ([i, n]) => {
          const items = [...document.querySelectorAll<HTMLElement>("li[data-guide-step]")];
          if (i === -1) document.querySelectorAll<HTMLElement>("[data-deck] figure.cmd").forEach((f, j) => (f.dataset["guideTest"] = String(j)));
          items.forEach((li, j) => (li.hidden = j !== i));
          document.querySelector<HTMLElement>("[data-guide-intro]")!.hidden = i !== -1;
          const fix = document.querySelector<HTMLElement>("[data-guide-fix]")!;
          const fixCode = document.querySelector<HTMLElement>("[data-stage-fix-code]")!;
          fix.hidden = fixCode.hidden = i !== n;
          if (i === n) document.querySelector<HTMLElement>("#guide")!.dataset["stageView"] = "fix";
          const line = items[i]?.querySelector<HTMLElement>("[data-guide-state]");
          if (line) line.textContent = "Done";
          const slot = items[i]?.querySelector("[data-guide-slot]");
          const fig = document.querySelector<HTMLElement>(`figure.cmd[data-guide-test="${i}"]`);
          if (slot && fig) slot.append(fig);
          // The stage fits its type to the slide (a ResizeObserver): let it run.
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const guide = document.querySelector<HTMLElement>("#guide")!;
          const narration = document.querySelector<HTMLElement>(".stage-narration")!;
          const se = document.scrollingElement!;
          const code = narration.querySelector<HTMLElement>("figure.cmd pre, figure.cmd .cmd-bot");
          const why = items[i]?.querySelector<HTMLElement>(".guide-why") ?? null;
          const head = items[i]?.querySelector<HTMLElement>(".guide-caption") ?? (i === n ? fix.querySelector<HTMLElement>(".guide-caption") : document.querySelector<HTMLElement>(".stage-title"));
          const fsS = 0.875 * parseFloat(getComputedStyle(document.documentElement).fontSize);
          const fsL = 1.1875 * parseFloat(getComputedStyle(document.documentElement).fontSize);
          // The fix slide's diff: at least --fs-s, inside the right-hand box, scrolling in its own box.
          const box = document.querySelector<HTMLElement>("[data-stage-box]")!.getBoundingClientRect();
          const scroll = fixCode.querySelector<HTMLElement>(".stage-fix-scroll");
          const diff = fixCode.querySelector<HTMLElement>(".diff .diff-line");
          const sr = scroll?.getBoundingClientRect();
          const points = fix.querySelector<HTMLElement>(".guide-fix-points");
          const fixProblems: string[] = [];
          if (i === n) {
            if (!scroll || !diff || !sr) fixProblems.push("no diff");
            else {
              if (parseFloat(getComputedStyle(diff).fontSize) < fsS - 0.01) fixProblems.push("diff under --fs-s");
              if (sr.left < box.left - 1 || sr.right > box.right + 1 || sr.top < box.top - 1 || sr.bottom > box.bottom + 1) fixProblems.push("diff outside the box");
              if (sr.height < 120) fixProblems.push(`diff box only ${Math.round(sr.height)}px tall`);
              if (scroll.scrollHeight > scroll.clientHeight + 1 && !/auto|scroll/.test(getComputedStyle(scroll).overflowY)) fixProblems.push("diff overflows without scrolling");
              if (scroll.scrollWidth > scroll.clientWidth + 1) fixProblems.push("diff scrolls sideways");
            }
            if (points && parseFloat(getComputedStyle(points).fontSize) < fsS - 0.01) fixProblems.push("points under --fs-s");
          }
          return {
            fixProblems,
            guide: guide.scrollWidth - guide.clientWidth,
            page: se.scrollWidth - se.clientWidth + Math.max(0, se.scrollHeight - se.clientHeight),
            across: narration.scrollWidth - narration.clientWidth,
            tall: narration.scrollHeight - narration.clientHeight,
            small: code !== null && parseFloat(getComputedStyle(code).fontSize) < fsS - 0.01,
            whySmall: why !== null && parseFloat(getComputedStyle(why).fontSize) < fsS - 0.01,
            headSmall: head !== null && parseFloat(getComputedStyle(head).fontSize) < fsL - 0.01,
            atMin: parseFloat(narration.style.getPropertyValue("--fit") || "1") <= 0.5 + 1e-6,
          };
        }, [i, n] as const);
        if (g.fixProblems.length > 0) wide.push(`${v.meta.id} fix slide: ${g.fixProblems.join(", ")}`);
        if (g.atMin) atMin.push(`${v.meta.id} step ${i + 1}`);
        if (g.headSmall) wide.push(`${v.meta.id} step ${i + 1}: headline under --fs-l`);
        if (g.guide > 0 || g.page > 0 || g.across > 0 || (w >= 900 && g.tall > 1) || g.small || g.whySmall) wide.push(`${v.meta.id} step ${i + 1}: guide +${g.guide}px, page +${g.page}px, narration +${g.across}px wide, narration +${g.tall}px tall${g.small ? ", command under --fs-s" : ""}${g.whySmall ? ", why under --fs-s" : ""}`);
      }
      // Then the recap (every lesson has one): its layer over the card, nothing sideways, the bar in the window, and
      // from 1024 px wide (a projector's size) the three blocks, title, stars and CWE fit the layer without scrolling (narrower, the layer scrolls).
      const r = await page.evaluate(async () => {
        const guide = document.querySelector<HTMLElement>("#guide")!;
        document.querySelector<HTMLElement>("[data-guide-fix]")!.hidden = true;
        document.querySelector<HTMLElement>("[data-stage-fix-code]")!.hidden = true;
        const layer = document.querySelector<HTMLElement>("[data-guide-summary]")!;
        layer.hidden = false;
        guide.dataset["stageView"] = "summary";
        await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
        const box = (el: Element) => el.getBoundingClientRect();
        const card = box(document.querySelector(".stage-card")!);
        const l = box(layer);
        const bar = box(document.querySelector(".stage-bar")!);
        const se = document.scrollingElement!;
        return {
          sideways: Math.max(se.scrollWidth - se.clientWidth, layer.scrollWidth - layer.clientWidth, guide.scrollWidth - guide.clientWidth),
          page: Math.max(0, se.scrollHeight - se.clientHeight),
          inCard: l.left >= card.left - 2 && l.right <= card.right + 2 && l.top >= card.top - 2 && l.bottom <= card.bottom + 2,
          barInside: bar.right <= window.innerWidth + 0.5 && bar.bottom <= window.innerHeight + 0.5,
          tall: layer.scrollHeight - layer.clientHeight,
          blocks: layer.querySelectorAll(".stage-summary-block").length,
        };
      });
      const recapProblems = [
        r.blocks !== 3 ? `${r.blocks} blocks` : "",
        r.sideways > 0 ? `+${r.sideways}px sideways` : "",
        r.page > 0 ? `page +${r.page}px` : "",
        r.inCard ? "" : "the layer leaves the card",
        r.barInside ? "" : "the bar leaves the window",
        w >= 1024 && r.tall > 1 ? `+${r.tall}px taller than the layer` : "",
      ].filter((p) => p !== "");
      if (recapProblems.length > 0) wide.push(`${v.meta.id} recap: ${recapProblems.join(", ")}`);
    }
    test.info().annotations.push({ type: "fit-min", description: `${w}×${h}: ${atMin.length === 0 ? "none" : atMin.join(", ")}` });
    console.log(`fit-min ${w}×${h}: ${atMin.length === 0 ? "none" : atMin.join(", ")}`);
    expect(wide).toEqual([]);
  });
}

test("stage below 900 px: the scrolling narration is reachable and scrolls by keyboard", async ({ page }) => {
  test.setTimeout(90_000);
  await projector(page);
  await page.goto("/v/ecb-prefs-cookie?step=2");
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("#guide")).toBeVisible();
  // A short window, so the slide overflows its 38vh box even at the smallest --fit.
  await page.setViewportSize({ width: 768, height: 600 });
  await expect(page.locator(".stage-narration")).toHaveAttribute("tabindex", "0");
  await expect(page.locator(".stage-narration")).toHaveAttribute("aria-label", "Narration");
  // The longest slide (the fix, with its four points): show it as the fit test does.
  await page.evaluate(async () => {
    for (const li of document.querySelectorAll<HTMLElement>("li[data-guide-step]")) li.hidden = true;
    document.querySelector<HTMLElement>("[data-guide-intro]")!.hidden = true;
    document.querySelector<HTMLElement>("[data-guide-fix]")!.hidden = false;
    document.querySelector<HTMLElement>("[data-stage-fix-code]")!.hidden = false;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  const over = await page.locator(".stage-narration").evaluate((el) => el.scrollHeight - el.clientHeight);
  expect(over, "this slide overflows its box").toBeGreaterThan(0);
  let reached = false;
  for (let i = 0; i < 15 && !reached; i++) {
    await page.keyboard.press("Shift+Tab");
    reached = await page.evaluate(() => document.activeElement?.matches(".stage-narration") ?? false);
  }
  expect(reached, "Shift+Tab from the bar reaches the narration").toBe(true);
  const ring = await page.locator(".stage-narration").evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(ring, "a visible focus ring").not.toBe("none");
  await page.keyboard.press("PageDown");
  await expect.poll(() => page.locator(".stage-narration").evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
});

test("stage at 375 px: the bar says which mode the step is in, and fits", async ({ page }) => {
  await projector(page);
  await page.goto("/v/path-traversal?step=2");
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("#guide")).toBeVisible();
  await expect(page.locator("[data-stage-modepos]")).toBeHidden(); // wide: the pills say it
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.locator("[data-stage-modepos]")).toHaveText("Attack · 0/5");
  const fits = await page.evaluate(() => {
    const bar = document.querySelector(".stage-bar")!;
    const inside = [...bar.querySelectorAll<HTMLElement>("button, p")].every((e) => {
      const r = e.getBoundingClientRect();
      return r.width === 0 || (r.right <= window.innerWidth && r.left >= 0);
    });
    return inside && bar.scrollWidth <= bar.clientWidth;
  });
  expect(fits).toBe(true);
});

// ---- one attack, then the fix: the closing slide ---------------------------------------------------

test("the fix slide closes the attack: the Fix text on the left, the real diff on the right, static", async ({ page }) => {
  test.setTimeout(240_000);
  const v = GUIDED.find((x) => x.meta.id === "path-traversal")!;
  const fix = fixSlide(v);
  await resetTarget("path-traversal");
  await clearLine();
  await openStage(page);
  await oneClient();
  const sends: string[] = [];
  page.on("request", (r) => {
    if ((r.url().endsWith("/api/terminal/send") && !isClear(r)) || r.url().endsWith("/api/victim/run")) sends.push(r.url());
  });
  for (let i = 0; i < 3; i++) await step(page);
  await expect(stateOf(page)).toHaveText("Done");
  const term = page.locator("iframe[data-terminal]");
  const termSrc = await term.getAttribute("src");
  const before = sends.length;
  await next(page).click();
  await expect(count(page)).toHaveText("Step 4 / 5");
  await expect(page.locator("#guide")).toHaveAttribute("data-stage-view", "fix");
  await expect(page.locator('[data-stage-pill="fix"]')).toHaveAttribute("aria-current", "step");
  await expect(page.locator('[data-stage-pill="attack"]')).not.toHaveAttribute("aria-current", /.*/);
  // Left: THE FIX, the Fix step's lead as the headline, and its points, inline code as code.
  const narration = page.locator("[data-guide-fix]");
  await expect(narration).toBeVisible();
  expect(await narration.locator(".guide-perspective").evaluate((el) => (el as HTMLElement).innerText)).toBe("THE FIX");
  await expect(narration.locator(".guide-caption")).toHaveText(fix.title.replace(/`/g, ""));
  await expect(narration.locator(".guide-caption code").first()).toHaveText("fixed.php");
  await expect(narration.locator(".guide-fix-points > li")).toHaveCount(fix.points.length);
  await expect(page.locator("li[data-guide-step]:not([hidden])")).toHaveCount(0);
  // Right: the file names and the real diff (the Fix step's own lines), large, scrolling in its box.
  const code = page.locator("[data-stage-fix-code]");
  await expect(code.locator(".stage-fix-file")).toHaveText(`${v.meta.source}/vulnerable.php → fixed.php`);
  const lesson = await page.context().newPage();
  await lesson.goto("/v/path-traversal?step=4");
  const fixStepLines = await lesson.locator("[data-deck] .diff .diff-line").allTextContents();
  await lesson.close();
  expect(await code.locator(".diff-line").allTextContents()).toEqual(fixStepLines);
  const look = await code.evaluate((el) => {
    const scroll = el.querySelector<HTMLElement>(".stage-fix-scroll")!;
    const box = scroll.getBoundingClientRect();
    // The first changed line fully in view: the header comments are scrolled past, to the first code.
    const visible = [...scroll.querySelectorAll<HTMLElement>(".diff-line.del, .diff-line.add")].find((l) => {
      const r = l.getBoundingClientRect();
      return r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
    });
    return {
      size: parseFloat(getComputedStyle(el.querySelector(".diff .diff-line")!).fontSize),
      fsS: 0.875 * parseFloat(getComputedStyle(document.documentElement).fontSize),
      overflow: getComputedStyle(scroll).overflowY,
      firstVisible: visible?.textContent ?? "",
      scrollTop: scroll.scrollTop,
      tabindex: scroll.getAttribute("tabindex"),
      page: document.scrollingElement!.scrollHeight - document.scrollingElement!.clientHeight,
    };
  });
  expect(look.size).toBeGreaterThanOrEqual(look.fsS);
  expect(look.size, "large: well above the lesson page's --fs-s").toBeGreaterThanOrEqual(1.1 * look.fsS);
  // This diff fits; a long one scrolls inside its box (the every-lesson fit test checks each diff).
  expect(look.overflow, "a long diff scrolls inside its box").toBe("auto");
  expect(look.firstVisible, "it opens at the first change of code, not the header comments").toContain("return nordvik_read_policy");
  expect(look.scrollTop, "scrolled down past the header").toBeGreaterThan(0);
  // The whole diff stays scrollable: up, the fixed header comment is there.
  await code.locator(".stage-fix-scroll").evaluate((el) => (el.scrollTop = 0));
  await expect(code.locator(".diff-line.add", { hasText: "// Fixed:" })).toBeInViewport();
  // Back where the slide opened, for the screenshots.
  await code.locator(".stage-fix-scroll").evaluate((el, top) => (el.scrollTop = top), look.scrollTop);
  expect(look.tabindex, "reachable by keyboard to scroll").toBe("0");
  expect(look.page).toBeLessThanOrEqual(0);
  // Static: no live view, no pointer, no still, nothing ran; the terminal stays connected behind it.
  await expect(page.locator(".victim-panel")).toBeHidden();
  await expect(page.locator(".pane-victim")).toHaveAttribute("inert", "");
  await expect(page.locator(".pane-attacker")).toHaveAttribute("inert", "");
  await expect(page.locator("[data-guide-pointer]")).toBeHidden();
  await expect(page.locator("[data-still-tag]:visible")).toHaveCount(0);
  expect(await term.getAttribute("src")).toBe(termSrc);
  await expect(page.locator("[data-guide-live]")).toHaveText(`Step 4 of 5. The fix. ${fix.title.replace(/`/g, "")}`);
  await settled(page);
  await page.screenshot({ path: `${SHOTS}task-9-fix-1280x800.png` });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await settled(page);
  await page.screenshot({ path: `${SHOTS}task-9-fix-1920x1080.png` });
  // On a phone the bar says Fix.
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.locator("[data-stage-modepos]")).toHaveText("Fix");
  await page.setViewportSize({ width: 1280, height: 800 });
  // Next is the recap (this lesson has its summary), Back the fix again; Back is the last attack step as it
  // was (its still), Next the fix again.
  await next(page).click();
  await expect(count(page)).toHaveText("Step 5 / 5");
  await expect(page.locator("#guide")).toHaveAttribute("data-stage-view", "summary");
  await page.locator("button[data-guide-back]").click();
  await expect(count(page)).toHaveText("Step 4 / 5");
  await expect(code).toBeVisible();
  await page.locator("button[data-guide-back]").click();
  await expect(count(page)).toHaveText("Step 3 / 5");
  await expect(page.locator("#guide")).toHaveAttribute("data-stage-view", "attacker");
  await expect(page.locator(".pane-attacker [data-still-tag]")).toBeVisible();
  await expect(page.locator("[data-still-terminal] pre")).toContainText("root:x:0:0:root");
  await expect(page.locator("[data-stage-modepos]")).toHaveText("Attack · 3/5");
  await next(page).click();
  await expect(count(page)).toHaveText("Step 4 / 5");
  await expect(code).toBeVisible();
  await page.waitForTimeout(500);
  expect(sends.slice(before), "the fix slide ran nothing").toEqual([]);
  await clearLine();
});

// ---- the recap: the second closing slide, for a lesson with summary-* keys ----------------------------

const RECAP_SHOTS = new URL("../../.superpowers/sdd/2026-12-07-stage-polish/", import.meta.url).pathname;

/** The terminal pane's size: the same on every slide (both panes stay laid out; the terminal is never resized). Its
 * position is left out: a slide transition moves the panel by a few pixels for 150 ms. */
const terminalBox = (page: Page) => page.locator(".pane-attacker").evaluate((el) => `${el.clientWidth}x${el.clientHeight}`);

test("the recap slide: three blocks, the stars and the CWE, Back to the fix", async ({ page }) => {
  test.setTimeout(240_000);
  const v = GUIDED.find((x) => x.meta.id === "path-traversal")!;
  await resetTarget("path-traversal");
  await clearLine();
  await openStage(page);
  await oneClient();
  await expect(page.locator("#guide")).toHaveAttribute("data-closing", "2");
  const sends: string[] = [];
  page.on("request", (r) => {
    if ((r.url().endsWith("/api/terminal/send") && !isClear(r)) || r.url().endsWith("/api/victim/run")) sends.push(r.url());
  });
  for (let i = 0; i < 3; i++) await step(page);
  await expect(stateOf(page)).toHaveText("Done");
  const onAttack = await terminalBox(page);
  const termSrc = await page.locator("iframe[data-terminal]").getAttribute("src");
  const before = sends.length;
  await next(page).click();
  await expect(count(page)).toHaveText("Step 4 / 5");
  const onFix = await terminalBox(page);
  // Focus in the fix's diff box: when that box hides for the recap, focus goes to the recap layer, not to body.
  await settled(page);
  await page.locator(".stage-fix-scroll").focus();
  await expect(page.locator(".stage-fix-scroll")).toBeFocused();
  await next(page).dispatchEvent("click");
  await expect(count(page)).toHaveText("Step 5 / 5");
  await expect(page.locator("[data-guide-summary]")).toBeFocused();
  // Under the recap nothing of the card takes focus: the narration and the view are inert.
  await expect(page.locator(".stage-narration")).toHaveAttribute("inert", "");
  await expect(page.locator("[data-stage-box]")).toHaveAttribute("inert", "");
  await expect(page.locator("[data-guide-summary]")).toHaveAttribute("tabindex", "0");
  await expect(page.locator("[data-guide-summary]")).toHaveAccessibleName("Recap");
  await expect(page.locator("#guide")).toHaveAttribute("data-stage-view", "summary");
  await expect(page.locator('[data-stage-pill="summary"]')).toHaveAttribute("aria-current", "step");
  await expect(page.locator('[data-stage-pill="fix"]')).not.toHaveAttribute("aria-current", /.*/);
  const recap = page.locator("[data-guide-summary]");
  await expect(recap).toBeVisible();
  expect(await recap.locator(".stage-kicker").evaluate((el) => (el as HTMLElement).innerText)).toBe("RECAP");
  await expect(recap.locator(".stage-summary-title")).toHaveText(v.meta.title);
  await expect(recap.locator(".stage-summary-block h3")).toHaveText(["Vulnerability", "Exploit", "Fix"]);
  const strip = (t: string) => t.replace(/`/g, "");
  await expect(recap.locator(".stage-summary-block p")).toHaveText([strip(v.meta.summary!.vulnerability), strip(v.meta.summary!.exploit), strip(v.meta.summary!.fix)]);
  await expect(recap.locator(".stage-summary-block p code").first()).toBeVisible();
  await expect(recap.locator(".severity")).toHaveAttribute("data-severity", String(v.meta.severity));
  await expect(recap.locator(".severity-reason")).toHaveText(v.meta.severityReason);
  await expect(recap.locator(".stage-summary-cwe")).toHaveText(/^CWE-22: /);
  await expect(recap.locator("a")).toHaveCount(0);
  // The fix's narration and diff are gone, the panes hidden and inert, no pointer, no still, nothing ran.
  await expect(page.locator("[data-guide-fix]")).toBeHidden();
  await expect(page.locator("[data-stage-fix-code]")).toBeHidden();
  await expect(page.locator(".victim-panel")).toBeHidden();
  await expect(page.locator(".pane-victim")).toHaveAttribute("inert", "");
  await expect(page.locator(".pane-attacker")).toHaveAttribute("inert", "");
  await expect(page.locator("[data-guide-pointer]")).toBeHidden();
  await expect(page.locator("[data-still-tag]:visible")).toHaveCount(0);
  await expect(page.locator("[data-guide-live]")).toHaveText(`Step 5 of 5. The recap. ${v.meta.title}`);
  // The terminal has one size on the attack, the fix and the recap, and stays connected.
  expect(onFix).toBe(onAttack);
  expect(await terminalBox(page)).toBe(onAttack);
  expect(await page.locator("iframe[data-terminal]").getAttribute("src")).toBe(termSrc);
  // 1280×800 (and 1920×950): the three blocks side by side, inside the card; the layer covers the card, nothing scrolls.
  const geometry = () =>
    page.evaluate(() => {
      const r = (el: Element) => el.getBoundingClientRect();
      const card = r(document.querySelector(".stage-card")!);
      const layer = document.querySelector<HTMLElement>("[data-guide-summary]")!;
      const blocks = [...layer.querySelectorAll(".stage-summary-block")].map(r);
      const se = document.scrollingElement!;
      const inside = (b: DOMRect) => b.left >= card.left - 1 && b.right <= card.right + 1 && b.top >= card.top - 1 && b.bottom <= card.bottom + 1;
      return {
        row: blocks.every((b) => Math.abs(b.top - blocks[0]!.top) < 1) && blocks[0]!.right <= blocks[1]!.left && blocks[1]!.right <= blocks[2]!.left,
        stacked: blocks[0]!.bottom <= blocks[1]!.top && blocks[1]!.bottom <= blocks[2]!.top,
        layerCovers: Math.abs(r(layer).left - card.left) <= 2 && Math.abs(r(layer).right - card.right) <= 2,
        inside: inside(r(layer)) && (layer.scrollHeight > layer.clientHeight + 1 || blocks.every(inside)),
        fitsLayer: layer.scrollHeight <= layer.clientHeight + 1,
        sideways: Math.max(se.scrollWidth - se.clientWidth, layer.scrollWidth - layer.clientWidth),
        page: se.scrollHeight - se.clientHeight,
        foot: r(layer.querySelector(".stage-summary-foot")!).bottom <= r(layer).bottom + 1,
      };
    });
  for (const [w, h] of [[1280, 800], [1920, 950]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await settled(page);
    const g = await geometry();
    expect(g, `${w}×${h}`).toMatchObject({ row: true, layerCovers: true, inside: true, fitsLayer: true, sideways: 0, foot: true });
    expect(g.page, `${w}×${h}: the page doesn't scroll`).toBeLessThanOrEqual(0);
    await settled(page);
    await page.screenshot({ path: `${RECAP_SHOTS}task-3-recap-${w}x${h}.png` });
  }
  // 900 and 480: still beside each other at 900; at 480 and below the blocks stack, and nothing scrolls sideways.
  await page.setViewportSize({ width: 900, height: 800 });
  await settled(page);
  expect((await geometry()).row, "900: side by side").toBe(true);
  await settled(page);
  await page.screenshot({ path: `${RECAP_SHOTS}task-3-recap-900x800.png` });
  for (const [w, h] of [[480, 800], [375, 800]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await settled(page);
    const g = await geometry();
    expect(g, `${w}×${h}`).toMatchObject({ stacked: true, layerCovers: true, sideways: 0 });
    await expect(page.locator("[data-stage-modepos]")).toHaveText("Recap");
    await settled(page);
    await page.screenshot({ path: `${RECAP_SHOTS}task-3-recap-${w}x${h}.png` });
  }
  // At 375 the layer scrolls; a keyboard reaches it (Tab from Next goes into it, never into the narration) and scrolls it.
  const layer = page.locator("[data-guide-summary]");
  expect(await layer.evaluate((el) => el.scrollHeight > el.clientHeight), "the recap scrolls at 375").toBe(true);
  await layer.focus();
  await page.keyboard.press("End");
  await expect.poll(() => layer.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await next(page).focus();
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press("Shift+Tab");
    expect(await page.evaluate(() => document.activeElement?.closest(".stage-narration, [data-stage-box]") === null), "focus never lands in the narration or the view").toBe(true);
  }
  await layer.evaluate((el) => (el.scrollTop = 0));
  await page.setViewportSize({ width: 1280, height: 800 });
  // Next on the recap is aria-disabled and does nothing (FW-6); Back is the fix, live (no still), its diff in view; Next the recap again.
  await expect(next(page)).toHaveAttribute("aria-disabled", "true");
  await next(page).dispatchEvent("click");
  await page.waitForTimeout(500);
  await expect(count(page)).toHaveText("Step 5 / 5");
  await page.locator("button[data-guide-back]").click();
  await expect(count(page)).toHaveText("Step 4 / 5");
  await expect(page.locator("#guide")).toHaveAttribute("data-stage-view", "fix");
  await expect(page.locator('[data-stage-pill="fix"]')).toHaveAttribute("aria-current", "step");
  await expect(recap).toBeHidden();
  await expect(page.locator(".stage-narration")).not.toHaveAttribute("inert", /.*/);
  await expect(page.locator("[data-stage-box]")).not.toHaveAttribute("inert", /.*/);
  await expect(page.locator("[data-guide-fix]")).toBeVisible();
  await expect(page.locator("[data-stage-fix-code]")).toBeVisible();
  await expect(page.locator("[data-guide-live]")).toHaveText(/^Step 4 of 5\. The fix\. /);
  await next(page).click();
  await expect(count(page)).toHaveText("Step 5 / 5");
  await expect(recap).toBeVisible();
  await page.waitForTimeout(500);
  expect(sends.slice(before), "the closing slides ran nothing").toEqual([]);
  await clearLine();
});

for (const via of ["menu", "Shift+R"] as const) {
test(`Reset and replay from the recap (${via}) replays the attack and lands on the recap`, async ({ page }) => {
  test.setTimeout(300_000);
  await resetTarget("path-traversal");
  await clearLine();
  await openStage(page);
  for (let i = 0; i < 3; i++) await step(page);
  await next(page).click();
  await next(page).click();
  await expect(count(page)).toHaveText("Step 5 / 5");
  await askReplay(page, via);
  // After the reset the attack's three steps run again by themselves (the last is the terminal's), then the recap shows.
  await expect(count(page)).not.toHaveText("Step 5 / 5", { timeout: 120_000 });
  await expect(count(page)).toHaveText("Step 5 / 5", { timeout: 120_000 });
  await expect(page.locator("#guide")).toHaveAttribute("data-stage-view", "summary");
  await expect(page.locator("[data-guide-summary]")).toBeVisible();
  await page.locator("button[data-guide-back]").click();
  await page.locator("button[data-guide-back]").click();
  await expect(count(page)).toHaveText("Step 3 / 5");
  await expect(stateOf(page)).toHaveText("Done");
  await clearLine();
});
}

// The stage's cursors: the real one is hidden over the slide and the live view (a transparent shield covers
// the cross-origin frames, which ignore the parent's cursor style), the bar keeps it, the pointer is black.
test.describe("stage cursor", () => {
  const cursorOf = (page: Page, sel: string) => page.locator(sel).first().evaluate((el) => getComputedStyle(el).cursor);

  test("the virtual pointer is black with a white outline, in the Victim and the attacker view", async ({ page }) => {
    await openStage(page);
    for (const view of ["victim", "attacker"]) {
      const seen = await page.evaluate((v) => {
        const root = document.querySelector<HTMLElement>("#guide")!;
        const pointer = document.querySelector<HTMLElement>("[data-guide-pointer]")!;
        root.dataset["stageView"] = v;
        pointer.hidden = false;
        const s = getComputedStyle(pointer, "::before");
        return { bg: s.backgroundColor, filter: s.filter };
      }, view);
      expect(seen.bg, view).toBe("rgb(0, 0, 0)");
      expect((seen.filter.match(/rgb\(255, 255, 255\)/g) ?? []).length, `${view}: two white layers in ${seen.filter}`).toBeGreaterThanOrEqual(2);
    }
  });

  test("cursor: none over the narration and the live view, a normal cursor on the bar", async ({ page }) => {
    await openStage(page);
    expect(await cursorOf(page, ".stage-narration")).toBe("none");
    expect(await cursorOf(page, ".stage-card")).toBe("none");
    expect(await cursorOf(page, "[data-stage-shield]")).toBe("none");
    for (const sel of ["button[data-guide-next]", "button[data-guide-back]", "button[data-stage-menu]", ".stage-bar"]) {
      expect(await cursorOf(page, sel), sel).not.toBe("none");
    }
    expect(await cursorOf(page, "button[data-guide-next]")).toBe("pointer");
    await page.locator("button[data-stage-menu]").click();
    expect(await cursorOf(page, "#stage-menu button[data-guide-exit]")).toBe("pointer");
  });

  test("the shield lies over the live view on an attack step, and is gone outside the stage", async ({ page }) => {
    await projector(page);
    await page.goto(LESSON);
    await expect(page.locator("[data-stage-shield]")).toBeHidden();
    await page.getByRole("button", { name: "Guided presentation" }).click();
    await expect(page.locator("#guide")).toBeVisible();
    const shield = page.locator("[data-stage-shield]");
    await expect(shield).toBeVisible();
    const panel = (await page.locator(".victim-panel").boundingBox())!;
    const s = (await shield.boundingBox())!;
    for (const k of ["x", "y", "width", "height"] as const) expect(Math.abs(s[k] - panel[k]), k).toBeLessThanOrEqual(1);
    const top = await page.evaluate(
      ([x, y]) => document.elementFromPoint(x!, y!)?.hasAttribute("data-stage-shield"),
      [panel.x + panel.width / 2, panel.y + panel.height / 2],
    );
    expect(top, "the shield is the element under the middle of the live view").toBe(true);
    // The bar is never under the shield.
    const nextBox = (await next(page).boundingBox())!;
    expect(await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest("button")?.hasAttribute("data-guide-next"), [nextBox.x + nextBox.width / 2, nextBox.y + nextBox.height / 2])).toBe(true);
    await menuItem(page, "exit");
    await expect(page.locator("#guide")).toBeHidden();
    await expect(shield).toBeHidden();
    expect(await page.locator("html").evaluate((el) => getComputedStyle(el).cursor)).not.toBe("none");
    await expect(page.locator("html")).not.toHaveAttribute("data-stage", /.*/);
  });

  test("on the fix slide there is no shield over the diff, and the diff scrolls by wheel", async ({ page }) => {
    test.setTimeout(240_000);
    await resetTarget("sqli-auth-bypass");
    await projector(page);
    await openGuide(page, "/v/sqli-auth-bypass?step=2");
    // The attack, then one Next onto the fix (another would be the recap: this lesson has one).
    const attack = await page.locator("li[data-guide-step]").count();
    for (let i = 0; i < attack; i += 1) await step(page);
    await next(page).click();
    await expect(page.locator("#guide")).toHaveAttribute("data-stage-view", "fix");
    await expect(page.locator("[data-stage-shield]")).toBeHidden();
    const scroll = page.locator(".stage-fix-scroll");
    await expect(scroll).toBeVisible();
    const box = (await scroll.boundingBox())!;
    const before = await scroll.evaluate((el) => ({ top: el.scrollTop, room: el.scrollHeight - el.clientHeight }));
    expect(before.room, "the diff overflows its box, so the wheel has something to scroll").toBeGreaterThan(0);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 300);
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(before.top);
    expect(await cursorOf(page, ".stage-fix-scroll")).toBe("none");
  });
});

test("a long fill keeps its last character in view, and the presenter's focus stays where it was", async ({ page }) => {
  await resetTarget("sqli-auth-bypass");
  await projector(page);
  await openGuide(page, "/v/sqli-auth-bypass?step=2");
  const field = page.frameLocator("iframe[data-victim]").locator('[name="customer"]');
  await expect(field).toHaveCount(1);
  const focusBefore = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200) ?? "");
  const value = `${"a".repeat(120)}Z`;
  let answer = "no-answer";
  for (let i = 0; i < 4 && answer === "no-answer"; i++) {
    answer = await page.evaluate(
      ({ value, n }) =>
        new Promise<string>((resolve) => {
          const target = document.querySelector<HTMLIFrameElement>("iframe[data-victim]")!.contentWindow!;
          const id = `scroll-${n}`;
          const on = (e: MessageEvent) => {
            const d = e.data as { type?: string; id?: string; reason?: string } | null;
            if (e.source !== target || d?.id !== id) return;
            if (d.type === "nordvik:filled" || d.type === "nordvik:fill-refused") {
              window.removeEventListener("message", on);
              resolve(d.type === "nordvik:filled" ? "filled" : (d.reason ?? "refused"));
            }
          };
          window.addEventListener("message", on);
          window.setTimeout(() => resolve("no-answer"), 4000);
          target.postMessage({ type: "nordvik:fill", id, field: "customer", value, delays: Array.from(value, () => 0) }, "*");
        }),
      { value, n: Math.floor(Math.random() * 1e9) },
    );
  }
  expect(answer).toBe("filled");
  await expect(field).toHaveValue(value);
  const inView = await field.evaluate((el) => (el as HTMLInputElement).scrollLeft + (el as HTMLInputElement).clientWidth >= (el as HTMLInputElement).scrollWidth - 1);
  expect(inView, "the end of the text is in view").toBe(true);
  expect(await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200) ?? "")).toBe(focusBefore);
});

test("a highlight marks the version after the UNION, in the frame only, and the still keeps it", async ({ page }) => {
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await resetTarget("sqli-union-enumeration");
  await projector(page);
  await openGuide(page, "/v/sqli-union-enumeration?step=2");
  const third = page.locator('li[data-guide-step][data-n="3"]');
  await expect(third).toHaveAttribute("data-highlight", "8.4.");
  const scrollBefore = await page.evaluate(() => window.scrollY);
  for (let i = 0; i < 3; i++) {
    await step(page);
    await expect(stateOf(page), `step ${i + 1}`).toHaveText("Done");
  }
  await expect(third).toHaveAttribute("data-highlight-state", "found");
  await expect(page.locator("[data-guide-live]")).toHaveText(/^Step 3: Done\. Look at: 8\.4\.$/);
  const mark = page.frameLocator("iframe[data-victim]").locator("mark.nordvik-highlight");
  await expect(mark).toHaveCount(1);
  await expect(mark).toHaveText("8.4.");
  const inView = await mark.evaluate((m) => {
    const r = m.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth;
  });
  expect(inView, "inside the frame's viewport").toBe(true);
  expect(await page.evaluate(() => window.scrollY), "the presenter's page never scrolls").toBe(scrollBefore);
  // Step 4 replaces the page; Back onto step 3 shows its still, with the mark.
  await step(page);
  await expect(stateOf(page)).toHaveText("Done");
  await page.locator("button[data-guide-back]").click();
  await expect(stillFrame(page)).toBeVisible();
  const kept = page.frameLocator("iframe[data-still-frame]").locator("mark");
  await expect(kept).toHaveCount(1);
  await expect(kept).toHaveText("8.4.");
});

// guide-<n>-wait: a page that answers slowly (one a language model writes) gets the lesson's own wait. The UNION
// step's answer is held back 15 s: past the stage's usual 5 s for the load plus 8 s for the highlight, inside 25 s.
for (const wait of ["25", null] as const) {
  test(`a step's answer that takes 15 s: ${wait === null ? "without guide-<n>-wait the highlight is missing" : "guide-<n>-wait: 25 waits for it, marks it and keeps it in the still"}`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await resetTarget("sqli-union-enumeration");
    if (wait !== null) {
      // As the parser adds the step's item, before the stage's module reads the steps (see "Back during the overlay").
      await page.addInitScript((seconds) => {
        new MutationObserver((_, obs) => {
          const li = document.querySelector('li[data-guide-step][data-n="3"]');
          if (!li) return;
          li.setAttribute("data-wait", seconds);
          obs.disconnect();
        }).observe(document, { childList: true, subtree: true });
      }, wait);
    }
    await page.route(
      (u) => u.pathname.endsWith("/v/sqli-union-enumeration/vulnerable/search") && decodeURIComponent(u.search.replace(/\+/g, " ")).includes("@@version"),
      async (route) => {
        await new Promise((r) => setTimeout(r, 15_000));
        await route.continue();
      },
    );
    await projector(page);
    await openGuide(page, "/v/sqli-union-enumeration?step=2");
    const third = page.locator('li[data-guide-step][data-n="3"]');
    if (wait !== null) await expect(third).toHaveAttribute("data-wait", wait);
    for (let i = 0; i < 3; i++) {
      await step(page);
      await expect(stateOf(page), `step ${i + 1}`).toHaveText("Done");
    }
    if (wait === null) {
      await expect(third).toHaveAttribute("data-highlight-state", "missing");
      return;
    }
    await expect(third).toHaveAttribute("data-highlight-state", "found");
    await expect(page.frameLocator("iframe[data-victim]").locator("mark.nordvik-highlight")).toHaveText("8.4.");
    // The still waited for the slow page too: Back from step 4 shows step 3 with its mark.
    await step(page);
    await page.locator("button[data-guide-back]").click();
    await expect(stillFrame(page)).toBeVisible();
    await expect(page.frameLocator("iframe[data-still-frame]").locator("mark")).toHaveText("8.4.");
  });
}

test("a highlight that isn't on the page changes nothing: not-found, and no mark", async ({ page }) => {
  await page.goto("/v/sqli-union-enumeration?step=2");
  await expect(page.frameLocator("iframe[data-victim]").locator('[name="q"]')).toHaveCount(1);
  const before = await page.frameLocator("iframe[data-victim]").locator("body").innerHTML();
  let answer = "no-answer";
  for (let i = 0; i < 4 && answer === "no-answer"; i++) {
    answer = await page.evaluate(
      (n) =>
        new Promise<string>((resolve) => {
          const target = document.querySelector<HTMLIFrameElement>("iframe[data-victim]")!.contentWindow!;
          const id = `missing-${n}`;
          const on = (e: MessageEvent) => {
            const d = e.data as { type?: string; id?: string; reason?: string } | null;
            if (e.source !== target || d?.id !== id) return;
            window.removeEventListener("message", on);
            resolve(d.type === "nordvik:highlight-refused" ? (d.reason ?? "refused") : (d.type ?? "other"));
          };
          window.addEventListener("message", on);
          window.setTimeout(() => resolve("no-answer"), 4000);
          target.postMessage({ type: "nordvik:highlight", id, text: "No such text on this page 9.9.9" }, "*");
        }),
      Math.floor(Math.random() * 1e9),
    );
  }
  expect(answer).toBe("not-found");
  await expect(page.frameLocator("iframe[data-victim]").locator("mark")).toHaveCount(0);
  expect(await page.frameLocator("iframe[data-victim]").locator("body").innerHTML()).toBe(before);
});

// ---- terminal highlights (guide-<n>-highlight on an attacker-terminal step) --------------------------------

const termFlash = (page: Page) => page.locator("[data-term-highlight]");
const FORCED = "/v/forced-browsing?step=2";

for (const reduced of [false, true]) {
  test(`a terminal highlight shows over the terminal, then fades${reduced ? " (reduced motion: gone without a transition)" : ""}`, async ({ page }) => {
    test.setTimeout(120_000);
    if (reduced) await page.emulateMedia({ reducedMotion: "reduce" });
    await resetTarget("forced-browsing");
    await clearLine();
    await projector(page);
    await openGuide(page, FORCED);
    const first = page.locator('li[data-guide-step][data-n="1"]');
    await expect(first).toHaveAttribute("data-highlight", "reports");
    await expect(termFlash(page)).toBeHidden();
    await next(page).click();
    // The overlay shows as soon as the command has run (before the step reports Done).
    await expect(termFlash(page)).toBeVisible({ timeout: 60_000 });
    const shownAt = Date.now();
    await expect(termFlash(page)).toHaveAttribute("aria-hidden", "true");
    const mark = termFlash(page).locator("mark.stage-term-mark");
    await expect(mark).toHaveCount(1);
    await expect(mark).toHaveText("reports");
    // Only spans of the parser's own classes and the one mark, as in a still.
    const kinds = await termFlash(page).locator("pre *").evaluateAll((els) => [...new Set(els.map((e) => `${e.tagName}${e.className === "" ? "" : `.${e.className.split(" ").every((c: string) => /^ansi-[a-z0-9-]+$/.test(c)) ? "ansi" : e.className}`}`))]);
    expect(kinds.every((k) => k === "SPAN" || k === "SPAN.ansi" || k === "MARK.stage-term-mark"), kinds.join(",")).toBe(true);
    await expect(stateOf(page)).toHaveText("Done");
    await expect(first).toHaveAttribute("data-highlight-state", "found");
    await expect(page.locator("[data-guide-live]")).toContainText("Look at: reports.");
    // No "As it was" tag: this is the live step.
    await expect(terminalTag(page)).toBeHidden();
    const duration = await termFlash(page).evaluate((el) => getComputedStyle(el).transitionDuration);
    // Under reduced motion the app's global rule leaves at most a token 1 ms.
    if (reduced) expect(parseFloat(duration)).toBeLessThan(0.01);
    else expect(duration).toBe("0.4s");
    // About 6 s, then gone.
    await page.waitForTimeout(Math.max(0, 4500 - (Date.now() - shownAt)));
    await expect(termFlash(page)).toBeVisible();
    await expect(termFlash(page)).toBeHidden({ timeout: 4000 });
    const gone = Date.now() - shownAt;
    expect(gone).toBeGreaterThan(5500);
    expect(gone).toBeLessThan(8500);
  });
}

test("Back during the overlay: the previous step without it, nothing re-shows later, and Next onto the newest is live", async ({ page }) => {
  test.setTimeout(240_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await resetTarget("path-traversal");
  await clearLine();
  // path-traversal's step 3 (the curl that prints /etc/passwd) gets a highlight for this test only.
  // Not by page.route: a presenter document served through route.fulfill gets its Victim frame as an opaque
  // origin ("null"), so no snapshot is ever answered and no Victim still is kept. The attribute is set as the
  // parser adds the step's item instead, before the stage's module reads the steps.
  await page.addInitScript(() => {
    new MutationObserver((_, obs) => {
      const li = document.querySelector('li[data-guide-step][data-n="3"][data-where="attacker-terminal"]');
      if (!li) return;
      li.setAttribute("data-highlight", "root:x:0:0:root");
      obs.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await projector(page);
  await openGuide(page);
  await expect(page.locator('li[data-guide-step][data-n="3"]')).toHaveAttribute("data-highlight", "root:x:0:0:root");
  for (let i = 0; i < 2; i++) {
    await step(page);
    await expect(stateOf(page), `step ${i + 1}`).toHaveText("Done");
  }
  await next(page).click();
  await expect(termFlash(page)).toBeVisible({ timeout: 60_000 });
  await expect(termFlash(page).locator("mark.stage-term-mark")).toHaveText("root:x:0:0:root");
  await expect(stateOf(page)).toHaveText("Done");
  await page.waitForTimeout(1000);
  // Back at about 2 s: step 2 as it was, no overlay.
  await page.locator("button[data-guide-back]").click();
  await expect(count(page)).toHaveText(/^Step 2 \//);
  await expect(termFlash(page)).toBeHidden();
  await expect(stillFrame(page)).toBeVisible();
  // The overlay's timer never shows anything again, here or over the still.
  await page.waitForTimeout(7000);
  await expect(termFlash(page)).toBeHidden();
  await expect(stillFrame(page)).toBeVisible();
  // Next onto the newest step: the live terminal, no overlay and no still.
  await next(page).click();
  await expect(count(page)).toHaveText(/^Step 3 \//);
  await expect(page.locator(".victim-panel")).not.toHaveAttribute("data-still", /.*/);
  await expect(page.locator("[data-still-terminal]")).toBeHidden();
  await expect(termFlash(page)).toBeHidden();
});

test("the terminal's still keeps the mark: Back to the highlighted step later shows it marked, tagged", async ({ page }) => {
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await resetTarget("forced-browsing");
  await clearLine();
  await projector(page);
  await openGuide(page, FORCED);
  for (let i = 0; i < 2; i++) {
    await step(page);
    await expect(stateOf(page), `step ${i + 1}`).toHaveText("Done");
  }
  await expect(termFlash(page)).toBeHidden();
  await page.locator("button[data-guide-back]").click();
  await expect(count(page)).toHaveText(/^Step 1 \//);
  await expect(page.locator("[data-still-terminal]")).toBeVisible();
  await expect(terminalTag(page)).toHaveText("As it was");
  const kept = page.locator("[data-still-terminal] pre mark.stage-term-mark");
  await expect(kept).toHaveCount(1);
  await expect(kept).toHaveText("reports");
  const inView = await kept.evaluate((m) => {
    const box = m.closest("[data-still-terminal]")!.getBoundingClientRect();
    const r = m.getBoundingClientRect();
    return r.top >= box.top && r.bottom <= box.bottom && r.left >= box.left && r.right <= box.right;
  });
  expect(inView, "the mark is inside the still's box").toBe(true);
  await expect(termFlash(page)).toBeHidden();
});
