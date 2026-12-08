// Browser checks from the 0.2.0 final fix wave: a safe Reset confirmation (F4), focus after Send
// (F4), the Demo layout keeping the trace and Reset in view (F9), the Attacker pane's states (F10),
// the trace stream after the back/forward cache (C3), long code that wraps (C12) and touch-sized
// text links (C13).
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { compose, waitHealthy } from "../stack/helpers.ts";

const PAGE = "/v/sqli-auth-bypass";

test("R then Enter does not reset the lab: the confirmation opens on Cancel", async ({ page }) => {
  const resets: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/reset")) resets.push(r.method());
  });
  await page.goto(`${PAGE}?step=2`);
  await page.locator(".deck-title").click();
  await page.keyboard.press("r");
  const dialog = page.locator("[data-reset-confirm]");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("[data-reset-cancel]")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.locator("[data-reset-status]")).toHaveText("");
  // Pressing R again while it's open must not move focus to the destructive button either.
  await page.keyboard.press("r");
  await page.keyboard.press("r");
  await expect(dialog.locator("[data-reset-cancel]")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  expect(resets).toEqual([]);
});

// Superseded by the review's ruling (A2): focus goes to "Go to the terminal", never into the
// terminal by itself and never left on Send. The full keyboard flow is in a11y-review.spec.ts.
test("after a successful Send, focus moves to Go to the terminal", async ({ page }) => {
  await page.goto(`${PAGE}?step=2`);
  await expect(page.locator("iframe[data-terminal]")).toHaveAttribute("src", /\/$/);
  const send = page.locator("article[data-deck] figure.cmd button[data-send]").first();
  await send.click();
  await expect(send).toHaveText(/^Sent/);
  expect(await page.evaluate(() => document.activeElement?.matches("button[data-terminal-focus]") ?? false)).toBe(true);
  await compose("exec", "-T", "attacker", "tmux", "send-keys", "-t", "=attack:", "C-u");
});

async function boxes(page: Page) {
  return page.evaluate(() => {
    const box = (s: string) => {
      const r = document.querySelector(s)!.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom };
    };
    return { vh: window.innerHeight, panel: box(".victim-panel"), victim: box(".victim-frame"), terminal: box(".terminal-frame"), trace: box(".trace"), reset: box("button[data-reset]") };
  });
}

for (const [width, height, projector] of [[1280, 800, false], [1024, 768, false], [1280, 800, true]] as const) {
  test(`at ${width}×${height}${projector ? " in projector mode" : ""}, the trace strip and Reset stay in view on the Demo step`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    if (projector) await page.addInitScript(() => localStorage.setItem("owasptop10.projector", "1"));
    await page.goto(`${PAGE}?step=2`);
    // Scroll until the panel's sticky top applies, then a bit further: it must stay put and fit.
    await page.evaluate(() => window.scrollTo(0, document.querySelector(".victim-panel")!.getBoundingClientRect().top + window.scrollY - 16));
    for (const extra of [0, 120]) {
      await page.evaluate((dy) => window.scrollBy(0, dy), extra);
      const b = await boxes(page);
      expect(b.panel.top, "the panel's top is in view").toBeGreaterThanOrEqual(0);
      expect(b.trace.top).toBeGreaterThanOrEqual(0);
      expect(b.trace.bottom, "the trace strip is in view").toBeLessThanOrEqual(b.vh);
      expect(b.reset.bottom, "Reset is in view").toBeLessThanOrEqual(b.vh);
      expect(b.victim.bottom - b.victim.top, "the victim keeps a usable height").toBeGreaterThanOrEqual(200);
      expect(b.terminal.bottom - b.terminal.top, "the terminal keeps a usable height").toBeGreaterThanOrEqual(140);
    }
  });
}

test("the Attacker pane says when the attacker box isn't running, and shows a placeholder until the terminal loads", async ({ page }) => {
    test.setTimeout(120_000);
  await page.goto(`${PAGE}?step=2`);
  const loading = page.locator("[data-terminal-loading]");
  await expect(loading).toHaveText("Connecting to the attacker terminal…");
  await expect(loading).toBeHidden();
  await expect(page.frameLocator("iframe[data-terminal]").locator("body")).not.toContainText("Bad Gateway");

  assert0((await compose("stop", "attacker")).code);
  try {
    await page.reload();
    const pane = page.locator(".pane-attacker");
    await expect(pane).toContainText("The attacker box isn't running.");
    await expect(pane.locator("figure.cmd code")).toHaveText("docker compose up -d attacker");
    await expect(pane.locator("iframe")).toHaveCount(0);
  } finally {
    assert0((await compose("start", "attacker")).code);
    await waitHealthy("attacker");
  }
});

function assert0(code: number): void {
  expect(code).toBe(0);
}

test("a page restored from the back/forward cache streams trace events again", async ({ page }) => {
  await page.goto(`${PAGE}?step=2`);
  // Playwright's Chromium runs without the back/forward cache, so replay what a restore does: the
  // page is hidden (the client closes its stream) and shown again with persisted set.
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  const marker = `bfcache-${Date.now()}`;
  const frame = page.frameLocator("iframe[data-victim]");
  await frame.locator("input[name=customer]").fill(marker);
  await frame.locator("input[name=secret]").fill("x");
  await frame.locator("form button, form input[type=submit]").first().click();
  await expect(page.locator("ol[data-trace]")).toContainText(marker);
});

test("at 375 px, long code wraps or can be scrolled with the keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  for (const step of [2, 3, 4]) {
    await page.goto(`${PAGE}?step=${step}`);
    const clipped = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("article[data-deck] pre")]
        .filter((p) => p.scrollWidth > p.clientWidth + 1 && p.tabIndex < 0)
        .map((p) => p.textContent?.slice(0, 40)),
    );
    expect(clipped, `step ${step}: code that clips without a way to reach it`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
  // The diff keeps its markers: every line still starts with its + or − column.
  await page.goto(`${PAGE}?step=4`);
  const markers = await page.locator(".diff-line.add, .diff-line.del").evaluateAll((els) => els.map((e) => getComputedStyle(e, "::before").content));
  expect(markers.length).toBeGreaterThan(0);
  for (const m of markers) expect(m).toMatch(/^"[+−]"$/);
});

for (const width of [375, 768]) {
  test(`at ${width} px, text links are at least 44 px tall`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    // `.cat-meta a` is a "Coming soon" category's info link: with all ten categories live (A09) the home page has
    // none, so it is checked only where it exists.
    const optional = new Set([".cat-meta a"]);
    const pages: [string, string][] = [
      ["/", ".cat-name a"],
      ["/", ".cat-meta a"],
      ["/c/A03", ".owasp-link"],
      ["/c/A03", ".variant-link"],
      [`${PAGE}?step=5`, "article[data-deck] .prose a"],
      ["/nowhere", "main a"],
    ];
    for (const [path, selector] of pages) {
      await page.goto(path);
      const heights = await page.locator(selector).evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
      if (!optional.has(selector)) expect(heights.length, `${path} ${selector} exists`).toBeGreaterThan(0);
      for (const h of heights) expect(h, `${path} ${selector}`).toBeGreaterThanOrEqual(44);
    }
  });
}
