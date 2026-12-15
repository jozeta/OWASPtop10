// Projector mode on a lesson page: the lesson's header sits in the thin fixed top bar beside the
// brand, the Victim/Attacker column is fixed from the bar's bottom edge to the bottom of the window
// and never scrolls, and only the left column (the steps, the instructions, the code) scrolls. The
// page itself never scrolls. Below the breakpoint, and outside projector mode, the layout stays.
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// One lesson from each live category; predictable-reset-token has the longest Demo step.
const LESSONS = ["idor-invoice-id", "sqli-auth-bypass", "predictable-reset-token", "ssrf-port-scan"];
const MAX_BAR = 64;

async function projector(page: Page, on: boolean): Promise<void> {
  await page.addInitScript((v) => localStorage.setItem("owasptop10.projector", v), on ? "1" : "0");
}

async function geometry(page: Page) {
  return page.evaluate(() => {
    const r = (el: Element | null) => {
      const b = el!.getBoundingClientRect();
      return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, height: b.height };
    };
    const panel = document.querySelector<HTMLElement>(".victim-panel");
    const left = document.querySelector<HTMLElement>("[data-lesson-scroll]");
    const se = document.scrollingElement!;
    return {
      vh: window.innerHeight,
      vw: window.innerWidth,
      bar: r(document.querySelector(".site-header")),
      barPosition: getComputedStyle(document.querySelector(".site-header")!).position,
      titleInBar: document.querySelector(".site-header h1") !== null,
      titleVisible: (() => {
        const h = document.querySelector<HTMLElement>(".site-header h1");
        if (!h) return false;
        const b = h.getBoundingClientRect();
        return b.width > 0 && b.height > 0;
      })(),
      panel: panel ? r(panel) : null,
      panelOverflow: panel ? panel.scrollHeight - panel.clientHeight : null,
      paneOverflow: [...document.querySelectorAll<HTMLElement>(".victim-panel > .pane, .victim-panel .victim-frame, .victim-panel .terminal-frame")]
        .filter((e) => e.offsetParent !== null)
        .map((e) => e.scrollHeight - e.clientHeight),
      left: left ? { box: r(left), scrollHeight: left.scrollHeight, clientHeight: left.clientHeight, overflowY: getComputedStyle(left).overflowY } : null,
      pageScroll: se.scrollHeight - se.clientHeight,
      pageScrollX: se.scrollWidth - se.clientWidth,
    };
  });
}

for (const [width, height] of [[1280, 800], [1920, 950]] as const) {
  for (const id of LESSONS) {
    test(`projector mode at ${width}×${height}, ${id}: header in the fixed bar, a fixed right column and only the left column scrolls`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await projector(page, true);
      await page.goto(`/v/${id}?step=2`);
      await expect(page.locator("html")).toHaveAttribute("data-lesson-bar", "split");

      const g = await geometry(page);
      // The header (category, vulnerability, title, CWE and cheat sheet) is in the bar, which is thin.
      expect(g.titleInBar, "the lesson title is in the top bar").toBe(true);
      expect(g.titleVisible).toBe(true);
      expect(g.barPosition).toBe("fixed");
      expect(g.bar.top).toBe(0);
      expect(g.bar.height, "the bar stays thin").toBeLessThanOrEqual(MAX_BAR);
      const bar = page.locator(".site-header");
      await expect(bar.locator(".crumbs a")).toBeVisible();
      await expect(bar.locator(".lesson-meta a", { hasText: /^CWE-\d+$/ })).toBeVisible();
      await expect(bar.locator(".lesson-meta a", { hasText: "OWASP cheat sheet" })).toBeVisible();
      await expect(bar.locator("h1")).toHaveAttribute("title", /.+/);

      // The right column: from the bar's bottom edge to the window's bottom, to the right edge, no scrollbars.
      expect(g.panel).not.toBeNull();
      expect(Math.abs(g.panel!.top - g.bar.bottom), "the right column starts at the bar's bottom").toBeLessThanOrEqual(0.5);
      expect(Math.abs(g.panel!.bottom - g.vh), "the right column reaches the bottom").toBeLessThanOrEqual(0.5);
      expect(Math.abs(g.panel!.right - g.vw)).toBeLessThanOrEqual(0.5);
      expect(g.panelOverflow, "the right column doesn't scroll").toBeLessThanOrEqual(0);
      for (const o of g.paneOverflow) expect(o, "no pane needs a scrollbar").toBeLessThanOrEqual(0);

      // Only the left column scrolls; the page itself doesn't, sideways neither.
      expect(g.pageScroll, "the page doesn't scroll").toBeLessThanOrEqual(0);
      expect(g.pageScrollX).toBeLessThanOrEqual(0);
      expect(g.left).not.toBeNull();
      expect(["auto", "scroll"]).toContain(g.left!.overflowY);
      expect(Math.abs(g.left!.box.top - g.bar.bottom)).toBeLessThanOrEqual(0.5);
      expect(g.left!.box.right).toBeLessThanOrEqual(g.panel!.left + 0.5);
      expect(g.left!.scrollHeight, "the Demo step is longer than the window").toBeGreaterThan(g.left!.clientHeight);

      const scroller = page.locator("[data-lesson-scroll]");
      await scroller.evaluate((el) => el.scrollTo(0, 400));
      await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
      const after = await geometry(page);
      expect(after.panel, "the right column doesn't move when the left one scrolls").toEqual(g.panel);
      expect(after.bar).toEqual(g.bar);
      expect(after.pageScroll).toBeLessThanOrEqual(0);
      expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(0);

      // The usual heights still hold: both panes stay usable.
      const h = (s: string) => page.locator(s).evaluate((el) => el.getBoundingClientRect().height);
      expect(await h(".victim-frame")).toBeGreaterThanOrEqual(200);
      expect(await h(".terminal-frame")).toBeGreaterThanOrEqual(140);
      await expect(page.locator("button[data-reset]")).toBeInViewport();
      await expect(page.locator(".trace")).toBeInViewport();
    });
  }
}

test("projector mode at 1280×800 with a long trace history: the frames keep their height and the column still fits", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await projector(page, true);
  await page.goto("/v/sqli-auth-bypass?step=2");
  const frame = page.frameLocator("iframe[data-victim]");
  for (let i = 0; i < 5; i++) {
    const marker = `history-${Date.now()}-${i}`;
    await frame.locator("input[name=customer]").fill(marker);
    await frame.locator("input[name=secret]").fill("x");
    await frame.locator("form button, form input[type=submit]").first().click();
    await expect(page.locator("ol[data-trace]")).toContainText(marker);
    await page.locator("iframe[data-victim]").evaluate((f) => ((f as HTMLIFrameElement).src = (f as HTMLIFrameElement).src));
    await frame.locator("input[name=customer]").waitFor();
  }
  const h = (s: string) => page.locator(s).evaluate((el) => el.getBoundingClientRect().height);
  expect(await h(".victim-frame")).toBeGreaterThanOrEqual(200);
  expect(await h(".terminal-frame")).toBeGreaterThanOrEqual(140);
  const g = await geometry(page);
  expect(g.panelOverflow).toBeLessThanOrEqual(0);
  expect(Math.abs(g.panel!.bottom - g.vh)).toBeLessThanOrEqual(0.5);
});

test("projector mode on a step without the Victim pane: the bar holds the header and the lesson scrolls under it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await projector(page, true);
  await page.goto("/v/predictable-reset-token?step=1");
  await expect(page.locator("html")).toHaveAttribute("data-lesson-bar", "single");
  const g = await geometry(page);
  expect(g.titleInBar).toBe(true);
  expect(g.bar.height).toBeLessThanOrEqual(MAX_BAR);
  expect(g.pageScroll).toBeLessThanOrEqual(0);
  expect(Math.abs(g.left!.box.top - g.bar.bottom)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(g.left!.box.bottom - g.vh)).toBeLessThanOrEqual(0.5);
});

test("P toggles the bar layout live, and the header goes back into the page", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await projector(page, false);
  await page.goto("/v/idor-invoice-id?step=2");
  await expect(page.locator("html")).not.toHaveAttribute("data-lesson-bar");
  await expect(page.locator(".site-header h1")).toHaveCount(0);
  await expect(page.locator("main h1")).toHaveCount(1);
  await page.locator(".deck-title").click();
  await page.keyboard.press("p");
  await expect(page.locator("html")).toHaveAttribute("data-lesson-bar", "split");
  await expect(page.locator(".site-header h1")).toHaveCount(1);
  await expect(page.locator("main h1")).toHaveCount(0);
  await page.keyboard.press("p");
  await expect(page.locator("html")).not.toHaveAttribute("data-lesson-bar");
  await expect(page.locator("main h1")).toHaveCount(1);
  // Back in the page: the header is above the steps again, as before.
  expect(await page.evaluate(() => document.querySelector(".steps-nav")!.previousElementSibling?.matches(".lesson-title, .lesson-also"))).toBe(true);
  // ...and the page scrolls as it always did.
  expect(await page.evaluate(() => document.scrollingElement!.scrollHeight > window.innerHeight)).toBe(true);
});

test("outside projector mode the page scrolls as before and the header stays in the page", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await projector(page, false);
  await page.goto("/v/predictable-reset-token?step=2");
  await expect(page.locator("main h1")).toHaveCount(1);
  const g = await geometry(page);
  expect(g.barPosition).toBe("static");
  expect(g.pageScroll).toBeGreaterThan(0);
});

for (const width of [375, 768]) {
  test(`projector mode at ${width} px keeps the stacked layout: no bar layout, no sideways scrolling`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await projector(page, true);
    await page.goto("/v/idor-invoice-id?step=2");
    await expect(page.locator("html")).not.toHaveAttribute("data-lesson-bar");
    await expect(page.locator("main h1")).toHaveCount(1);
    const g = await geometry(page);
    expect(g.pageScrollX).toBeLessThanOrEqual(0);
    expect(g.pageScroll).toBeGreaterThan(0);
  });
}

test("projector mode at 1024×768: the bar layout fits, its links are at least 44 px tall, nothing scrolls sideways", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await projector(page, true);
  await page.goto("/v/idor-invoice-id?step=2");
  await expect(page.locator("html")).toHaveAttribute("data-lesson-bar", "split");
  const g = await geometry(page);
  expect(g.pageScrollX).toBeLessThanOrEqual(0);
  expect(g.pageScroll).toBeLessThanOrEqual(0);
  expect(g.bar.height).toBeLessThanOrEqual(MAX_BAR);
  const heights = await page
    .locator(".site-header a, .site-header button, .victim-panel button, .victim-panel .switch a")
    .evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent !== null).map((e) => [e.textContent?.trim(), e.getBoundingClientRect().height] as const));
  for (const [name, hgt] of heights) expect(hgt, `${name} is a 44 px target`).toBeGreaterThanOrEqual(44);
});

test("in the bar, keyboard focus on a header link shows the whole title, and Go to the terminal still works", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await projector(page, true);
  await page.goto("/v/predictable-reset-token?step=2");
  const h1 = page.locator(".site-header h1");
  await page.locator(".site-header .crumbs a").focus();
  // Focus within the header lets the title wrap instead of cutting it off.
  expect(await h1.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && getComputedStyle(el).whiteSpace !== "nowrap")).toBe(true);
  // The skip link still leads to the lesson.
  await expect(page.locator("a.skip-link")).toHaveAttribute("href", "#main");
  await expect(page.locator("iframe[data-terminal]")).toHaveAttribute("src", /\/$/);
  await page.locator("button[data-terminal-focus]").click();
  await expect.poll(() => page.evaluate(() => document.activeElement?.matches("iframe[data-terminal]") ?? false)).toBe(true);
});

test("Victim only in the bar layout disconnects the terminal and gives the Victim the whole column", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 950 });
  await projector(page, true);
  await page.goto("/v/idor-invoice-id?step=2");
  const both = await page.locator(".victim-frame").evaluate((el) => el.getBoundingClientRect().height);
  await page.getByRole("button", { name: "Victim only" }).click();
  await expect(page.locator("iframe[data-terminal]")).toHaveAttribute("src", "about:blank");
  const alone = await page.locator(".victim-frame").evaluate((el) => el.getBoundingClientRect().height);
  expect(alone).toBeGreaterThan(both + 100);
  const g = await geometry(page);
  expect(g.panelOverflow).toBeLessThanOrEqual(0);
  expect(Math.abs(g.panel!.bottom - g.vh)).toBeLessThanOrEqual(0.5);
  await page.getByRole("button", { name: "Both" }).click();
  await expect(page.locator("iframe[data-terminal]")).toHaveAttribute("src", /\/$/);
  // Leave the default for the next tests.
  await page.evaluate(() => localStorage.removeItem("owasptop10.layout"));
});

test("P keeps keyboard focus on a header link while the header moves into the bar and back", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await projector(page, false);
  await page.goto("/v/idor-invoice-id?step=2");
  const cwe = page.locator(".lesson-meta a", { hasText: /^CWE-\d+$/ });
  await cwe.focus();
  await page.keyboard.press("p");
  await expect(page.locator("html")).toHaveAttribute("data-lesson-bar", "split");
  await expect(page.locator(".site-header .lesson-meta a", { hasText: /^CWE-\d+$/ })).toBeFocused();
  await page.keyboard.press("p");
  await expect(page.locator("html")).not.toHaveAttribute("data-lesson-bar");
  await expect(page.locator("main .lesson-meta a", { hasText: /^CWE-\d+$/ })).toBeFocused();
});

test("in the bar the title itself takes focus (keyboard or tap) and then shows in full; back in the page it doesn't", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await projector(page, true);
  await page.goto("/v/csrf-token-unchecked?step=2");
  const h1 = page.locator(".site-header h1");
  await expect(h1).toHaveAttribute("tabindex", "0");
  await h1.focus();
  expect(await h1.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && getComputedStyle(el).whiteSpace !== "nowrap")).toBe(true);
  await page.locator(".deck-title").click();
  await page.keyboard.press("p");
  await expect(page.locator("main h1")).not.toHaveAttribute("tabindex");
});

/** Every lesson id, from the content folder the presenter reads. */
function allLessons(): string[] {
  const root = new URL("../../content/", import.meta.url).pathname;
  const ids: string[] = [];
  for (const cat of readdirSync(root)) {
    if (cat === "chains") continue; // content/chains holds the breach chains, not lessons (CHAINS_DIR)
    for (const group of readdirSync(join(root, cat))) {
      for (const f of readdirSync(join(root, cat, group))) ids.push(/^id:\s*(\S+)/m.exec(readFileSync(join(root, cat, group, f), "utf8"))![1]!);
    }
  }
  return ids;
}

for (const [width, height] of [[1024, 768], [1280, 800], [1920, 950]] as const) {
  test(`projector mode at ${width}×${height}, every lesson: nothing scrolls sideways, the header stays clear of the site links, the bar's targets stay in the bar`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height });
    await projector(page, true);
    for (const id of allLessons()) {
      await page.goto(`/v/${id}?step=2`);
      await expect(page.locator("html"), id).toHaveAttribute("data-lesson-bar", "split");
      const m = await page.evaluate(() => {
        const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
        const over = (s: string) => {
          const e = document.querySelector<HTMLElement>(s)!;
          return e.scrollWidth - e.clientWidth;
        };
        const bar = box(".site-header");
        const targets = [...document.querySelectorAll<HTMLElement>(".site-header a, .site-header button")]
          .filter((e) => e.offsetParent !== null)
          .map((e) => ({ name: e.textContent?.trim(), top: e.getBoundingClientRect().top, bottom: e.getBoundingClientRect().bottom, h: e.getBoundingClientRect().height }));
        return {
          bar: { top: bar.top, bottom: bar.bottom, h: bar.height },
          body: over("body"),
          panel: over(".victim-panel"),
          header: over(".site-header"),
          titleRight: box(".site-header .lesson-title").right,
          navLeft: box(".site-header .site-nav").left,
          brandRight: box(".site-header .brand").right,
          titleLeft: box(".site-header .lesson-title").left,
          targets,
        };
      });
      expect(m.body, `${id}: the left column doesn't scroll sideways`).toBeLessThanOrEqual(0);
      expect(m.panel, `${id}: the right column doesn't scroll sideways`).toBeLessThanOrEqual(0);
      expect(m.header, `${id}: the bar doesn't overflow`).toBeLessThanOrEqual(0);
      expect(m.titleRight, `${id}: the header ends before the site links`).toBeLessThanOrEqual(m.navLeft);
      expect(m.titleLeft, `${id}: the header starts after the brand`).toBeGreaterThanOrEqual(m.brandRight);
      expect(m.bar.h, `${id}: the bar stays thin`).toBeLessThanOrEqual(MAX_BAR);
      for (const t of m.targets) {
        expect(t.h, `${id}: ${t.name} is a 44 px target`).toBeGreaterThanOrEqual(44);
        expect(t.bottom, `${id}: ${t.name} stays inside the bar`).toBeLessThanOrEqual(m.bar.bottom + 0.5);
        expect(t.top, `${id}: ${t.name} stays inside the bar`).toBeGreaterThanOrEqual(m.bar.top - 0.5);
      }
    }
  });
}

for (const [width, height] of [[1280, 800], [1920, 950]] as const) {
  test(`projector mode at ${width}×${height}: the five steps fit on one line`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await projector(page, true);
    await page.goto("/v/predictable-reset-token?step=2");
    const tops = await page.locator(".steps a").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(new Set(tops).size, `step tops ${tops.join(", ")}`).toBe(1);
    const h = await page.locator(".steps a").first().evaluate((e) => e.getBoundingClientRect().height);
    expect(h).toBeGreaterThanOrEqual(44);
  });
}

test("projector mode: the lesson's other-lab listing lines are hidden and the page still fits", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await projector(page, false);
  await page.goto("/v/ssrf-link-preview?step=2");
  // One line per other lab that lists it: the 2025 edition, then the API Security Top 10.
  const lines = page.locator("p.lesson-also");
  await expect(lines).toHaveCount(2);
  for (const line of await lines.all()) await expect(line).toBeVisible();
  await projector(page, true);
  await page.goto("/v/ssrf-link-preview?step=2");
  await expect(page.locator("html")).toHaveAttribute("data-lesson-bar", "split");
  await expect(lines).toHaveCount(2);
  for (const line of await lines.all()) await expect(line).toBeHidden();
  const g = await geometry(page);
  expect(g.pageScroll, "the page doesn't scroll").toBeLessThanOrEqual(0);
  expect(g.panelOverflow).toBeLessThanOrEqual(0);
});
