// Browser checks from the pre-merge review: the terminal never takes the page's keys on load (A1),
// the way into and out of the terminal and the Send focus flow (A2), Send keeping focus on a
// failure (A3), the single-key shortcut switch (A4), the trace log scrolling by keyboard (A5),
// Escape closing the Reset confirmation from anywhere (A12), a second Reset press never sending a
// reset (CR4), and the 3:1 control borders and pressed cue (A8).
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { ORIGINS, compose } from "../stack/helpers.ts";

const PAGE = "/v/sqli-auth-bypass";

/** Waits until the terminal frame has loaded and had its chance to grab focus. */
async function terminalLoaded(page: Page): Promise<void> {
  await expect(page.locator("[data-terminal-loading]")).toBeHidden();
  await expect(page.frameLocator("iframe[data-terminal]").locator(".xterm")).toBeVisible();
  await page.waitForTimeout(1500);
}

/** Keys typed now reach the shell: xterm's input has focus inside the terminal frame. */
async function terminalHasKeys(page: Page): Promise<boolean> {
  const term = page.frames().find((f) => f.url().startsWith(ORIGINS.terminal));
  if (!term) return false;
  return term.evaluate(() => document.hasFocus() && (document.activeElement?.classList.contains("xterm-helper-textarea") ?? false));
}

const activeIs = (page: Page, selector: string) => page.evaluate((s) => document.activeElement?.matches(s) ?? false, selector);
const pane = async () => (await compose("exec", "-T", "attacker", "tmux", "capture-pane", "-p", "-t", "=attack:")).stdout;
const clearLine = () => compose("exec", "-T", "attacker", "tmux", "send-keys", "-t", "=attack:", "C-u");

test("A1: on steps 2 to 4 the terminal does not keep focus, so the arrow keys work right after load", async ({ page }) => {
  await page.goto(`${PAGE}?step=2`);
  await terminalLoaded(page);
  expect(await activeIs(page, "iframe[data-terminal]"), "the terminal frame does not hold focus").toBe(false);
  expect(await terminalHasKeys(page)).toBe(false);
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/step=3/);
  await terminalLoaded(page);
  await page.keyboard.press("ArrowLeft");
  await expect(page).toHaveURL(/step=2/);
  await terminalLoaded(page);
  await page.keyboard.press("p");
  await expect(page.locator("html")).toHaveAttribute("data-projector", "");
  await page.keyboard.press("p");
});

test("A2: the terminal is out of the tab order; Go to the terminal focuses it, and a click into it keeps it", async ({ page }) => {
  await page.goto(`${PAGE}?step=2`);
  await terminalLoaded(page);
  await expect(page.locator("iframe[data-terminal]")).toHaveAttribute("tabindex", "-1");
  await expect(page.locator(".terminal-hint")).toHaveText("To leave the terminal: click outside it, or press F6 (⌘L on a Mac), then Tab.");
  const go = page.getByRole("button", { name: "Go to the terminal" });
  await go.focus();
  await page.keyboard.press("Enter");
  // The frame reconnects, and the terminal takes the keys (iframe.focus() alone would only reach
  // the frame's <body>).
  await terminalLoaded(page);
  expect(await activeIs(page, "iframe[data-terminal]")).toBe(true);
  expect(await terminalHasKeys(page)).toBe(true);
  // Typing now goes to the shell.
  const marker = `go-${Date.now()}`;
  await page.keyboard.type(`echo ${marker}`);
  await expect.poll(pane).toContain(`echo ${marker}`);
  await clearLine();
  // A click outside gives the page its keys back; a click into the terminal is the presenter's choice.
  await page.locator(".deck-title").click();
  expect(await activeIs(page, "iframe[data-terminal]")).toBe(false);
  await page.frameLocator("iframe[data-terminal]").locator(".xterm").click();
  await page.waitForTimeout(500);
  expect(await activeIs(page, "iframe[data-terminal]"), "a click into the terminal keeps focus there").toBe(true);
  expect(await terminalHasKeys(page)).toBe(true);
});

test("A2: after Send, focus is on Go to the terminal; Enter focuses the terminal and the next Enter runs the command", async ({ page }) => {
  await page.goto(`${PAGE}?step=2`);
  await terminalLoaded(page);
  await clearLine();
  const send = page.locator("article[data-deck] figure.cmd button[data-send]").first();
  await send.focus();
  await page.keyboard.press("Enter");
  await expect(send).toHaveText(/^Sent/);
  await expect(page.getByRole("button", { name: "Go to the terminal" })).toBeFocused();
  await page.keyboard.press("Enter");
  await terminalLoaded(page);
  expect(await terminalHasKeys(page)).toBe(true);
  await page.keyboard.press("Enter");
  // The lesson's first attacker command: the injected login answers with a redirect to the back office.
  await expect.poll(pane, { timeout: 15_000 }).toMatch(/303 -> http:\/\/shop:3000\/v\/sqli-auth-bypass\/vulnerable\/admin/);
  await compose("exec", "-T", "attacker", "tmux", "send-keys", "-t", "=attack:", "clear", "Enter");
});

test("A2: Go to the terminal works right after typing in the Victim pane", async ({ page }) => {
  // Focus was last in the Victim frame, so the page's window gets its focus event late: that must
  // not undo the presenter's choice of the terminal.
  await page.goto(`${PAGE}?step=2`);
  await terminalLoaded(page);
  await page.frameLocator("iframe[data-victim]").locator("input[name=customer]").fill("someone");
  await page.getByRole("button", { name: "Go to the terminal" }).press("Enter");
  await terminalLoaded(page);
  expect(await terminalHasKeys(page)).toBe(true);
});

test("A3: a failed Send keeps focus on the Send button", async ({ page }) => {
  await page.route("**/api/terminal/send", (route) => route.fulfill({ status: 502, contentType: "application/json", body: '{"error":"x"}' }));
  await page.goto(`${PAGE}?step=2`);
  const send = page.locator("article[data-deck] figure.cmd button[data-send]").first();
  await send.focus();
  await page.keyboard.press("Enter");
  await expect(send).toHaveText("Not sent: the attacker terminal isn't reachable");
  await expect(send).toBeFocused();
  await expect(send).not.toHaveAttribute("aria-disabled", "true");
});

test("A4: single-key shortcuts can be turned off and stay off; the arrows still work", async ({ page }) => {
  await page.goto(`${PAGE}?step=2`);
  await terminalLoaded(page);
  const toggle = page.locator("[data-shortcuts-toggle]");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("button[data-reset]")).toHaveAttribute("aria-keyshortcuts", "R");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("button[data-reset]")).not.toHaveAttribute("aria-keyshortcuts", /./);
  await page.locator(".deck-title").click();
  for (const k of ["r", "p", "3", "h"]) await page.keyboard.press(k);
  await expect(page.locator("[data-reset-confirm]")).toBeHidden();
  await expect(page.locator("html")).not.toHaveAttribute("data-projector", "");
  await expect(page).not.toHaveURL(/mode=fixed/);
  await expect(page.locator("[data-deck]")).not.toHaveAttribute("data-hint", "");
  // Remembered on the next page, About included, and arrows still move the deck.
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/step=3/);
  await expect(page.locator("[data-shortcuts-toggle]")).toHaveAttribute("aria-pressed", "false");
  await page.goto("/about");
  await expect(page.locator("[data-shortcuts-toggle]")).toHaveAttribute("aria-pressed", "false");
  await page.locator("[data-shortcuts-toggle]").click();
  await page.goto(`${PAGE}?step=2`);
  await page.locator(".deck-title").click();
  await page.keyboard.press("r");
  await expect(page.locator("[data-reset-confirm]")).toBeVisible();
});

test("A5: the trace log takes focus and scrolls with the keyboard", async ({ page }) => {
  await page.goto(`${PAGE}?step=2`);
  const frame = page.frameLocator("iframe[data-victim]");
  for (let i = 0; i < 12; i++) {
    await frame.locator("input[name=customer]").fill(`scroll-${i}`);
    await frame.locator("input[name=secret]").fill("x");
    await frame.locator("form button, form input[type=submit]").first().click();
    await expect(page.locator("ol[data-trace]")).toContainText(`scroll-${i}`);
  }
  const log = page.getByRole("log", { name: "What the shop did" });
  await log.focus();
  await expect(log).toBeFocused();
  await log.evaluate((el) => (el.scrollTop = 0));
  await page.keyboard.press("PageDown");
  await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
});

test("A12: Escape closes the Reset confirmation wherever focus is", async ({ page }) => {
  await page.goto(`${PAGE}?step=2`);
  const dialog = page.locator("[data-reset-confirm]");
  const reset = page.locator("button[data-reset]");
  await reset.click();
  await expect(dialog).toBeVisible();
  await expect(reset).toHaveAttribute("aria-expanded", "true");
  // Focus moved on, out of the confirmation: Escape still closes it, and focus stays put.
  await page.locator("article[data-deck] figure.cmd button[data-copy]").first().focus();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(reset).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("article[data-deck] figure.cmd button[data-copy]").first()).toBeFocused();
});

test("CR4: a second Reset press during a reset says Already resetting and sends nothing", async ({ page }) => {
  test.setTimeout(90_000);
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/reset") && r.method() === "POST") posts.push(r.url());
  });
  await page.goto(`${PAGE}?step=2`);
  const status = page.locator("[data-reset-status]");
  await page.locator("button[data-reset]").click();
  await page.locator("[data-reset-confirm] [data-reset-yes]").click();
  await expect(status).toHaveAttribute("data-state", "running");
  await page.locator("button[data-reset]").click();
  await expect(status).toContainText("Already resetting");
  await expect(page.locator("[data-reset-confirm]")).toBeHidden();
  await expect(status).toHaveAttribute("data-state", "done", { timeout: 60_000 });
  expect(posts).toHaveLength(1);
});

/** Contrast ratio of two CSS colours as the browser computes them (rgb/rgba over the page colour). */
async function contrast(page: Page, selector: string, prop: "borderTopColor" | "backgroundColor"): Promise<number> {
  return page.evaluate(
    ([s, p]) => {
      const parse = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
      const lum = ([r, g, b]: number[]) => {
        const f = (v: number) => {
          const x = v / 255;
          return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
      };
      const el = document.querySelector(s)!;
      const page = parse(getComputedStyle(document.body).backgroundColor);
      const [r, g, b, a = 1] = parse(getComputedStyle(el)[p as "borderTopColor"]);
      const mixed = [r!, g!, b!].map((v, i) => v * a + page[i]! * (1 - a));
      const [l1, l2] = [lum(mixed), lum(page)].sort((x, y) => y - x);
      return (l1! + 0.05) / (l2! + 0.05);
    },
    [selector, prop] as const,
  );
}

for (const scheme of ["light", "dark"] as const) {
  test(`A8: control borders and the pressed cue reach 3:1 (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto(`${PAGE}?step=2`);
    for (const s of ["button[data-reset]", ".switch", "[data-shortcuts-toggle]"]) {
      expect(await contrast(page, s, "borderTopColor"), `${s} border`).toBeGreaterThanOrEqual(3);
    }
    await page.locator("[data-projector-toggle]").click();
    expect(await contrast(page, "[data-projector-toggle]", "backgroundColor"), "pressed Projector fill").toBeGreaterThanOrEqual(3);
    const mark = await page.locator("[data-projector-toggle]").evaluate((el) => getComputedStyle(el, "::before").maskImage || getComputedStyle(el, "::before").webkitMaskImage);
    expect(mark, "a check mark, not colour alone").toContain("check.svg");
    await page.locator("[data-projector-toggle]").click();
  });
}

/** WCAG contrast ratio of two colours as the browser computes them (rgb(), rgba() or color(srgb)). */
function ratio(fg: string, bg: string): number {
  const parse = (c: string): number[] => {
    const n = (c.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);
    return c.startsWith("color(") ? n.slice(0, 3).map((v) => v * 255) : n.slice(0, 3);
  };
  const lum = ([r, g, b]: number[]) => {
    const f = (v: number) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
  };
  const [hi, lo] = [lum(parse(fg)), lum(parse(bg))].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

test("the stage's bar and narration meet the contrast and target rules", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => localStorage.setItem("owasptop10.projector", "1"));
  await page.goto("/v/path-traversal?step=2");
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("#guide")).toBeVisible();
  const c = await page.evaluate(() => {
    const css = (s: string, p: string) => getComputedStyle(document.querySelector(s)!).getPropertyValue(p);
    // The backdrop is a gradient from the lab's dark paper (--paper, its lighter end and so the harder one
    // for light text) to near black; the bar sits on it. A probe resolves the token to a colour.
    const probe = document.createElement("span");
    probe.style.backgroundColor = "var(--paper)";
    document.querySelector("#guide")!.append(probe);
    const paper = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return {
      backdrop: paper,
      narration: css(".stage-narration", "background-color"),
      count: css(".stage-count", "color"),
      menu: css(".stage-menu-button", "color"),
      kicker: css(".stage-intro .stage-kicker", "color"),
      stepKicker: css("li[data-where^='attacker'] .guide-perspective", "color"),
      sectionLabel: css(".guide-section", "color"),
      round: css(".stage-back", "border-top-color"),
      next: css(".stage-next", "background-color"),
      nextIcon: css(".stage-next", "color"),
    };
  });
  // Text: 4.5:1 against what it sits on.
  expect(ratio(c.count, c.backdrop), "step count on the backdrop").toBeGreaterThanOrEqual(4.5);
  expect(ratio(c.menu, c.backdrop), "More on the backdrop").toBeGreaterThanOrEqual(4.5);
  expect(ratio(c.kicker, c.narration), "kicker on the narration").toBeGreaterThanOrEqual(4.5);
  expect(ratio(c.stepKicker, c.narration), "attacker kicker on the narration").toBeGreaterThanOrEqual(4.5);
  expect(ratio(c.sectionLabel, c.narration), "section label on the narration").toBeGreaterThanOrEqual(4.5);
  expect(ratio(c.nextIcon, c.next), "Next's arrow on its fill").toBeGreaterThanOrEqual(4.5);
  // Controls: 3:1 for the round button's edge and Next's fill against the backdrop.
  expect(ratio(c.round, c.backdrop), "Back's border").toBeGreaterThanOrEqual(3);
  expect(ratio(c.next, c.backdrop), "Next's fill").toBeGreaterThanOrEqual(3);
  // Targets: every control of the bar and every menu item is at least 44 × 44.
  await page.locator("button[data-stage-menu]").click();
  const boxes = await page.locator(".stage-bar button").evaluateAll((els) => els.map((e) => [e.className, e.getBoundingClientRect().width, e.getBoundingClientRect().height] as const));
  for (const [name, w, h] of boxes) {
    expect(w, `${name} width`).toBeGreaterThanOrEqual(44);
    expect(h, `${name} height`).toBeGreaterThanOrEqual(44);
  }
  for (const item of await page.locator("#stage-menu button").all()) {
    const b = (await item.boundingBox())!;
    expect(b.height, "menu item height").toBeGreaterThanOrEqual(44);
    expect(b.width, "menu item width").toBeGreaterThanOrEqual(44);
  }
});
