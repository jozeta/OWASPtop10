// The guided stage (projector mode, the Demo step): a full-window stage where Next and Back step through
// the lesson's own Demo fences, the step's real figure sits in the narration, and one view shows at a time.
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
/** Next, then wait until the step has finished (Done or a failure text); a payload typed at the human pace can take up to 2 minutes. */
async function step(page: Page): Promise<void> {
  await next(page).click();
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 130_000 });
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
  await expect(count(page)).toHaveText("Step 0 / 7");
  await expect(page.locator("[data-stage-pill]")).toHaveText(["1 Vulnerable", "2 Naive fix", "3 Fixed"]);
  await expect(page.locator('[data-stage-pill="vulnerable"]')).toHaveAttribute("aria-current", "step");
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
  await expect(count(page)).toHaveText("Step 3 / 7");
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
  const term = page.locator("iframe[data-terminal]");
  const src = await term.getAttribute("src");
  expect(src).toBe(await term.getAttribute("data-src"));
  // Counts the frame's loads from here on: a reconnect would be one.
  await term.evaluate((f) => {
    (window as unknown as { termLoads: number }).termLoads = 0;
    f.addEventListener("load", () => ((window as unknown as { termLoads: number }).termLoads += 1));
  });
  // Victim, victim, terminal, victim.
  for (let i = 0; i < 4; i++) {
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
  expect(await page.evaluate(() => (window as unknown as { termLoads: number }).termLoads)).toBe(0);
  await clearLine();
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
  await expect(count(page)).toHaveText("Step 0 / 7");
  await expect(page.locator("[data-reset-confirm]")).toBeHidden();
  await page.keyboard.press("ArrowRight");
  await expect(count(page)).toHaveText("Step 1 / 7");
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
  // On: Space is Next, Shift+R asks for the reset of Reset and replay.
  await page.locator("[data-shortcuts-toggle]").evaluate((b) => (b as HTMLButtonElement).click());
  await expect(page.locator("[data-guide-replay]")).toHaveAttribute("aria-keyshortcuts", "Shift+R");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(" ");
  await expect(count(page)).toHaveText("Step 2 / 7");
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
  await expect(count(page)).toHaveText("Step 1 / 7");
  await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
  await page.waitForTimeout(300);
  await expect(count(page)).toHaveText("Step 1 / 7");
  // The menu button opens the menu and doesn't step either.
  await page.locator("button[data-stage-menu]").click();
  await page.locator("button[data-stage-menu]").click();
  await expect(count(page)).toHaveText("Step 1 / 7");
  await page.locator("li[data-guide-step]:not([hidden]) .guide-caption").click();
  await expect(count(page)).toHaveText("Step 2 / 7");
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
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 3 / 7");
  await expect(stateOf(page)).toHaveText(/^Not sent/);
  await page.unrouteAll();
  await step(page);
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 3 / 7");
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
  // It jumped: no animation ran or is running, and it sits on the address bar.
  expect(await page.locator("[data-guide-pointer]").evaluate((el) => el.getAnimations().length)).toBe(0);
  const bar = (await page.locator(".victim-address .address-url").boundingBox())!;
  const p = (await page.locator("[data-guide-pointer]").boundingBox())!;
  expect(p.x + p.width / 2 >= bar.x && p.x + p.width / 2 <= bar.x + bar.width).toBe(true);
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

  const centre = (b: { x: number; y: number; width: number; height: number }) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  const inside = (pt: { x: number; y: number }, b: { x: number; y: number; width: number; height: number }) => pt.x >= b.x && pt.x <= b.x + b.width && pt.y >= b.y && pt.y <= b.y + b.height;

  test("a victim step: the pointer clicks the field, the payload appears key by key, then the form submits", async ({ page }) => {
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
          atFirstKey = inside(centre(pointer), box);
        }
        return v;
      },
      (v) => v === payload,
    );
    const prefixes = new Set(values.filter((v) => v.length > 0 && v.length < payload.length && payload.startsWith(v)));
    expect(prefixes.size, `typed key by key: ${JSON.stringify([...prefixes])}`).toBeGreaterThanOrEqual(3);
    expect(atFirstKey, "the pointer is on the field when the first key appears").toBe(true);
    await expect(next(page)).not.toHaveAttribute("aria-disabled", "true", { timeout: 30_000 });
    await expect(stateOf(page)).toHaveText("Done");
    // Step 2: the password, then the pointer clicks Sign in and the page submits.
    await step(page);
    await expect(stateOf(page)).toHaveText("Done");
    await expect(page.frameLocator("iframe[data-victim]").locator("body")).toContainText("Welcome back, admin");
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
    const lesson = GUIDED.find((v) => v.guide.some((s) => s.where === "victim-mail"));
    test.skip(!lesson, "no lesson has a victim-mail step yet");
    test.setTimeout(240_000);
    await resetTarget(lesson!.meta.id);
    await clearLine();
    await projector(page);
    await openGuide(page, `/v/${lesson!.meta.id}?step=2`);
    const at = lesson!.guide.findIndex((s) => s.where === "victim-mail");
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
    await clearLine();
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
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 1 / 7");
  await expect(live).toHaveText("Step 1 of 7. Vulnerable. First the page as staff use it. Open the travel policy:");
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

async function expectReopensClean(page: Page, total: number): Promise<void> {
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("[data-guide-intro]")).toBeVisible();
  await expect(page.locator("[data-guide-count]")).toHaveText(`Step 0 / ${total}`);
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
  await menuItem(page, "exit");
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
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 5 / 7");
  // The replay runs steps 1 to 4; step 3 is the Send: exit while it is held.
  const send = await holdSend(page);
  await menuItem(page, "replay");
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
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 1 / 7");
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
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 2 / 7");
  await next(page).click();
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 3 / 7");
  await expect(stateOf(page)).toHaveText("Done");
  await page.waitForTimeout(500);
  expect(sends).toEqual(["POST"]);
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
  { category: "A07", lesson: "session-fixation", steps: [{ address: /\/sso\/login/ }, {}, { frame: /henrik\.dahl/ }, { resetFirst: true }, { terminal: true }] },
  { category: "A10", lesson: "ssrf-redirect", steps: [{}, {}, { frame: /DEMO-ACCESS-KEY-NOT-REAL/ }, { terminal: true }, { terminal: true }] },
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
      const total = await page.locator("li[data-guide-step]").count();
      // A second Send would be a second request to the presenter.
      const sends: string[] = [];
      page.on("request", (r) => {
        if (r.url().endsWith("/api/terminal/send")) sends.push(r.method());
      });
      let lastCommand = "";
      for (const [i, proof] of walk.steps.entries()) {
        if (proof.resetFirst) await resetTarget(walk.lesson);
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
      // Back once: the previous step and its caption; a further Next shows the done step without a second run.
      const sentBefore = sends.length;
      const caption = await page.locator("li[data-guide-step]:not([hidden]) .guide-caption").textContent();
      await page.locator("button[data-guide-back]").click();
      await expect(page.locator("[data-guide-count]")).toHaveText(`Step ${walk.steps.length - 1} / ${total}`);
      expect(await page.locator("li[data-guide-step]:not([hidden]) .guide-caption").textContent()).not.toBe(caption);
      await next(page).click();
      await expect(stateOf(page)).toHaveText("Done");
      if (lastCommand !== "") {
        await page.waitForTimeout(800);
        expect(sends.length, "no second Send").toBe(sentBefore);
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
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 2 / 7");
  await menuItem(page, "replay");
  await page.locator("[data-reset-yes]").click();
  await expect(page.locator("[data-victim-address]")).toHaveText(/doc=travel-policy\.txt$/, { timeout: 90_000 });
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 2 / 7", { timeout: 30_000 });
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
  await expect(page.locator("[data-guide-count]")).toHaveText("Step 3 / 6");
  // The reset clears the trace strip (off the stage) and the replayed sign-in puts its query back,
  // so the row from before the reset goes and a new one comes.
  const before = await page.locator("ol[data-trace] li").first().elementHandle();
  await menuItem(page, "replay");
  await page.locator("[data-reset-yes]").click();
  await expect.poll(() => before!.evaluate((li) => li.isConnected), { timeout: 90_000 }).toBe(false);
  // The replay ends on step 3, not run, after typing and submitting steps 1 and 2 again by itself.
  await expect.poll(async () => `${await page.locator("[data-guide-count]").textContent()}|${await stateOf(page).textContent()}`, { timeout: 90_000 }).toBe("Step 3 / 6|");
  await expect(page.locator("ol[data-trace] li").first()).toBeAttached();
  await expect(page.frameLocator("iframe[data-victim]").locator("body")).toContainText("Welcome back, admin");
  await clearLine();
});

// ---- every lesson's guide fits sideways at both stage sizes ----------------------------------------

const GUIDED = (await loadCatalog(new URL("../../content", import.meta.url).pathname, { collector: new URL(ORIGINS.collector).host })).flatMap((c) => c.variants).filter((v) => v.guide.length > 0);

for (const [w, h] of [[1280, 800], [1920, 1080], [1024, 768]] as const) {
  test(`at ${w}×${h} no lesson's stage scrolls, sideways or in its narration, whichever step it shows`, async ({ page }) => {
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
        const g = await page.evaluate(async (i) => {
          const items = [...document.querySelectorAll<HTMLElement>("li[data-guide-step]")];
          if (i === -1) document.querySelectorAll<HTMLElement>("[data-deck] figure.cmd").forEach((f, j) => (f.dataset["guideTest"] = String(j)));
          items.forEach((li, j) => (li.hidden = j !== i));
          document.querySelector<HTMLElement>("[data-guide-intro]")!.hidden = i !== -1;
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
          const fsS = 0.875 * parseFloat(getComputedStyle(document.documentElement).fontSize);
          return {
            guide: guide.scrollWidth - guide.clientWidth,
            page: se.scrollWidth - se.clientWidth,
            tall: narration.scrollHeight - narration.clientHeight,
            small: code !== null && parseFloat(getComputedStyle(code).fontSize) < fsS - 0.01,
          };
        }, i);
        if (g.guide > 0 || g.page > 0 || g.tall > 1 || g.small) wide.push(`${v.meta.id} step ${i + 1}: guide +${g.guide}px, page +${g.page}px, narration +${g.tall}px tall${g.small ? ", command under --fs-s" : ""}`);
      }
    }
    expect(wide).toEqual([]);
  });
}
