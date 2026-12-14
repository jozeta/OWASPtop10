// The presenter's micro-animations: short, decorative, and never in the way. Under
// prefers-reduced-motion nothing animates; with motion, the main flows (a step change, the mode
// switch, Copy and Send) behave exactly as before, and the decoration shows up on top.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { compose } from "../stack/helpers.ts";

const LESSON = "/v/sqli-auth-bypass";

/** Every animation of the presenter's own document (frames are other documents and are not counted). */
const running = (page: Page) =>
  page.evaluate(() =>
    document.getAnimations().map((a) => {
      const t = (a.effect as KeyframeEffect | null)?.target as Element | null;
      return `${a instanceof CSSAnimation ? a.animationName : a instanceof CSSTransition ? a.transitionProperty : "?"} on ${t?.tagName.toLowerCase()}.${t?.className}`;
    }),
  );

test.describe("under prefers-reduced-motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("nothing animates on the home page, a category page or a lesson, and the flows still work", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("ol.cats > li.cat")).toHaveCount(30);
    expect(await running(page), "home").toEqual([]);
    // Hover and focus move nothing either.
    await page.locator("li.cat-live").first().hover();
    expect(await page.locator("li.cat-live > .cat-icon").first().evaluate((el) => getComputedStyle(el).transform)).toBe("none");

    await page.goto("/c/A03");
    await expect(page.locator("li.variant-row").first()).toBeVisible();
    expect(await running(page), "category").toEqual([]);

    await page.goto(`${LESSON}?step=1`);
    await page.locator(".deck-title").click();
    await page.keyboard.press("ArrowRight");
    await expect(page).toHaveURL(/step=2/);
    await expect(page.locator(".deck-title")).toContainText("Demo");
    expect(await running(page), "after the step change").toEqual([]);

    await page.locator('[data-switch] a[data-mode="fixed"]').click();
    await expect(page.locator(".victim-panel")).toHaveAttribute("data-current-mode", "fixed");
    await page.waitForTimeout(100);
    expect(await running(page), "after the mode switch").toEqual([]);

    await page.locator("[data-reset]").click();
    await expect(page.locator("[data-reset-confirm]")).toBeVisible();
    expect(await running(page), "the Reset confirmation").toEqual([]);
    await page.locator("[data-reset-cancel]").click();

    const copy = page.locator("article[data-deck] figure.cmd button[data-copy]").first();
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await copy.click();
    await expect(copy).toHaveText("Copied");
    await page.waitForTimeout(50);
    expect(await running(page), "after Copy").toEqual([]);
  });
});

test("with motion, the decoration is there and the flows behave as before", async ({ page }) => {
  await page.goto("/");
  // The cards rise in once, one after another.
  const names = await page.locator("li.cat").first().evaluate((el) => el.getAnimations().map((a) => (a as CSSAnimation).animationName));
  expect(names).toContain("rise-in");
  const delays = await page.locator("li.cat").evaluateAll((els) => els.slice(0, 4).map((e) => parseFloat(getComputedStyle(e).animationDelay)));
  for (let i = 1; i < delays.length; i++) expect(delays[i]!).toBeGreaterThan(delays[i - 1]!);
  await expect.poll(() => page.locator("li.cat").last().evaluate((el) => getComputedStyle(el).opacity)).toBe("1");

  await page.goto(`${LESSON}?step=1`);
  await page.locator(".deck-title").click();
  await page.keyboard.press("ArrowRight");
  await expect(page).toHaveURL(/step=2/);
  // The new step's content comes in; the action (the navigation) already happened.
  expect(await page.locator("article[data-deck]").evaluate((el) => getComputedStyle(el).animationName)).toBe("step-in");

  // The mode switch: the frame loads at once, a thin bar shows while it loads, the new mode's pill comes in.
  const pane = page.locator(".pane-victim");
  await page.locator('[data-switch] a[data-mode="naive"]').click();
  await expect(page.locator(".victim-panel")).toHaveAttribute("data-current-mode", "naive");
  await expect(page.locator("iframe[data-victim]")).toHaveAttribute("src", /\/naive\//);
  expect(await page.locator('[data-switch] a[aria-current="true"]').evaluate((el) => getComputedStyle(el).animationName)).toBe("mode-in");
  await expect(pane).not.toHaveAttribute("data-loading", /.*/, { timeout: 15_000 });

  // Copy: the label changes at once and the button says how it went.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const copy = page.locator("article[data-deck] figure.cmd button[data-copy]").first();
  await copy.click();
  await expect(copy).toHaveText("Copied");
  await expect(copy).toHaveAttribute("data-flash", "ok");

  // Send: the text reaches the terminal as before, and the button gets the success state.
  const send = page.locator("article[data-deck] figure.cmd button[data-send]").first();
  await send.click();
  await expect(send).toHaveText(/^Sent/);
  await expect(send).toHaveAttribute("data-flash", "ok");
  expect(await page.evaluate(() => document.activeElement?.matches("button[data-terminal-focus]") ?? false)).toBe(true);
  await compose("exec", "-T", "attacker", "tmux", "send-keys", "-t", "=attack:", "C-u");

  // Reset's confirmation comes in, and Cancel still closes it at once.
  await page.locator("[data-reset]").click();
  const dialog = page.locator("[data-reset-confirm]");
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((el) => getComputedStyle(el).animationName)).toBe("pop-in");
  await page.locator("[data-reset-cancel]").click();
  await expect(dialog).toBeHidden();
});

test("a failed Send shakes its button and keeps focus on it", async ({ page }) => {
  await page.goto(`${LESSON}?step=2`);
  await page.route("**/api/terminal/send", (r) => r.fulfill({ status: 502 }));
  const send = page.locator("article[data-deck] figure.cmd button[data-send]").first();
  await send.click();
  await expect(send).toHaveText(/^Not sent/);
  await expect(send).toHaveAttribute("data-flash", "fail");
  expect(await send.evaluate((el) => getComputedStyle(el).animationName)).toBe("shake");
});

test("the Victim pane's loading bar: on while the presenter loads a page into the frame, off at load", async ({ page }) => {
  await page.goto(`${LESSON}?step=2`);
  const pane = page.locator(".pane-victim");
  await expect(page.frameLocator("iframe[data-victim]").locator("input[name=customer]")).toBeVisible();
  await expect(pane).not.toHaveAttribute("data-loading", /.*/);
  // Hold the next page so the bar can be seen, then let it through.
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/v/sqli-auth-bypass/fixed/**", async (route) => {
    await held;
    await route.continue();
  });
  await page.locator('[data-switch] a[data-mode="fixed"]').click();
  await expect(pane).toHaveAttribute("data-loading", "");
  expect(await pane.evaluate((el) => getComputedStyle(el.querySelector(".pane-head")!, "::after").content)).not.toBe("none");
  release();
  await expect(pane).not.toHaveAttribute("data-loading", /.*/);
});

test("the loading bar gives up after 15 s when the frame never loads", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto(`${LESSON}?step=2`);
  const pane = page.locator(".pane-victim");
  await expect(page.frameLocator("iframe[data-victim]").locator("input[name=customer]")).toBeVisible();
  await page.route("**/v/sqli-auth-bypass/naive/**", () => {
    // never answered: the frame's load never comes
  });
  await page.locator('[data-switch] a[data-mode="naive"]').click();
  await expect(pane).toHaveAttribute("data-loading", "");
  await page.waitForTimeout(13_000);
  await expect(pane, "still loading before 15 s").toHaveAttribute("data-loading", "");
  await expect(pane).not.toHaveAttribute("data-loading", /.*/, { timeout: 5_000 });
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("a new trace row slides in at the top of the strip's history", async ({ page }) => {
  await page.goto(`${LESSON}?step=2`);
  const frame = page.frameLocator("iframe[data-victim]");
  const marker = `motion-${Date.now()}`;
  await frame.locator("input[name=customer]").fill(marker);
  await frame.locator("input[name=secret]").fill("x");
  await frame.locator("form button, form input[type=submit]").first().click();
  const row = page.locator("ol[data-trace] li.trace-row", { hasText: marker }).first();
  await expect(row).toBeVisible();
  expect(await row.evaluate((el) => getComputedStyle(el).animationName)).toBe("row-in");
});

test("the stage's transition is transform and opacity only, 300 ms", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => localStorage.setItem("owasptop10.projector", "1"));
  await page.goto("/v/path-traversal?step=2");
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.locator("#guide")).toBeVisible();
  const seen = await page.evaluate(async () => {
    const html = document.documentElement;
    const card = document.querySelector<HTMLElement>(".stage-card")!;
    const panel = document.querySelector<HTMLElement>(".lesson-body > .victim-panel")!;
    const secs = (s: string) => s.split(",").map((v) => parseFloat(v) * (v.trim().endsWith("ms") ? 0.001 : 1));
    const props = (a: Animation) => [...new Set((a.effect as KeyframeEffect).getKeyframes().flatMap((k) => Object.keys(k)))].filter((k) => !["offset", "easing", "composite", "computedOffset"].includes(k)).sort();
    // The out half: a transition on the card and the live view.
    html.setAttribute("data-stage-transition", "out");
    const out = {
      property: getComputedStyle(card).transitionProperty,
      duration: getComputedStyle(card).transitionDuration,
      panelProperty: getComputedStyle(panel).transitionProperty,
    };
    // The in half: animations on the card (the card's own entrance and the turn) and on the panel.
    html.setAttribute("data-stage-transition", "in");
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const cardStyle = getComputedStyle(card);
    const animated = [...card.getAnimations(), ...panel.getAnimations()].filter((a) => a instanceof CSSAnimation).map((a) => ({ name: (a as CSSAnimation).animationName, props: props(a) }));
    const inn = { names: cardStyle.animationName, durations: secs(cardStyle.animationDuration), animated };
    html.removeAttribute("data-stage-transition");
    return { out, inn };
  });
  expect(seen.out.property.split(",").map((v) => v.trim()).sort()).toEqual(["opacity", "transform"]);
  expect(seen.out.panelProperty.split(",").map((v) => v.trim()).sort()).toEqual(["opacity", "transform"]);
  expect(seen.inn.names).toContain("stage-turn");
  // 300 ms: the card's longest animation, and the out half (150 ms) plus the turn (150 ms).
  expect(Math.max(...seen.inn.durations)).toBeCloseTo(0.3, 3);
  expect(seen.out.duration).toBe("0.15s, 0.15s");
  expect(seen.inn.animated.length).toBeGreaterThan(0);
  for (const a of seen.inn.animated) expect(a.props.every((p) => p === "opacity" || p === "transform"), `${a.name} animates ${a.props.join(", ")}`).toBe(true);
});
