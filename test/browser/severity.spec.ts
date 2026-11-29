// The severity stars: five slots under the CWE on every lesson row of a category page, as many
// filled as the lesson's front matter says, one image with the rating and its reason for assistive
// tech, and a short pop-in that is off under prefers-reduced-motion.
import { expect, test } from "@playwright/test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const CONTENT = new URL("../../content/", import.meta.url).pathname;

/** id → [severity, reason] from the lesson files, the same source the presenter reads. */
function ratings(category: string): Map<string, [number, string]> {
  const out = new Map<string, [number, string]>();
  for (const group of readdirSync(join(CONTENT, category))) {
    for (const f of readdirSync(join(CONTENT, category, group))) {
      const text = readFileSync(join(CONTENT, category, group, f), "utf8");
      const id = /^id:\s*(\S+)/m.exec(text)![1]!;
      out.set(id, [Number(/^severity:\s*(\d)/m.exec(text)![1]), /^severity_reason:\s*(.+)$/m.exec(text)![1]!.trim()]);
    }
  }
  return out;
}

for (const width of [375, 1280]) {
  for (const category of ["A01", "A03", "A07", "A10"]) {
    test(`at ${width} px, every ${category} lesson row shows five star slots under the CWE, filled as its front matter says`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/c/${category}`);
      const expected = ratings(category);
      const rows = page.locator("li.variant-row");
      await expect(rows).toHaveCount(expected.size);
      for (const row of await rows.all()) {
        const id = (await row.locator("a.variant-link").getAttribute("href"))!.replace("/v/", "");
        const [n, reason] = expected.get(id)!;
        const stars = row.locator(".severity");
        await expect(stars).toHaveAttribute("role", "img");
        await expect(stars).toHaveAttribute("aria-label", `Severity ${n} of 5: ${reason}`);
        await expect(stars.locator(".star")).toHaveCount(5);
        await expect(stars.locator(".star.star-on")).toHaveCount(n);
        await expect(stars.locator("svg").first()).toHaveAttribute("aria-hidden", "true");
        // Under the CWE and right-aligned with it.
        const cwe = (await row.locator(".variant-cwe").boundingBox())!;
        const box = (await stars.boundingBox())!;
        expect(box.y, `${id}: under the CWE`).toBeGreaterThanOrEqual(cwe.y + cwe.height - 1);
        expect(Math.abs(box.x + box.width - (cwe.x + cwe.width)), `${id}: right-aligned`).toBeLessThanOrEqual(1.5);
        expect(box.height, `${id}: about a line tall`).toBeLessThanOrEqual(24);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });
  }
}

test("the stars pop in when their row is seen, one after another", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/c/A03");
  const first = page.locator("li.variant-row .severity").first();
  await expect(first).toHaveAttribute("data-stars", "in");
  const delays = await first.locator(".star-on").evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).animationDelay)));
  expect(delays.length).toBeGreaterThan(1);
  for (let i = 1; i < delays.length; i++) expect(delays[i]!).toBeGreaterThan(delays[i - 1]!);
  // Filled stars end up fully shown.
  await expect.poll(() => first.locator(".star-on").first().evaluate((e) => getComputedStyle(e).opacity)).toBe("1");
});

test("under prefers-reduced-motion the stars do not animate and are all there", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/c/A01");
  const stars = page.locator(".severity .star");
  await expect(stars.first()).toBeVisible();
  expect(await page.locator(".severity").first().getAttribute("data-stars")).toBeNull();
  const running = await stars.evaluateAll((els) => els.reduce((n, e) => n + e.getAnimations().length, 0));
  expect(running).toBe(0);
  expect(await page.locator(".severity .star-on").first().evaluate((e) => getComputedStyle(e).opacity)).toBe("1");
});

test("the lesson header shows the stars with their reason as text; projector mode's thin bar shows the stars", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/v/idor-invoice-id?step=1");
  const [n, reason] = ratings("A01").get("idor-invoice-id")!;
  const sev = page.locator("main .lesson-severity");
  // The reason is visible text next to the stars, so the stars' own label is just the rating.
  await expect(sev.locator(".severity")).toHaveAttribute("aria-label", `Severity ${n} of 5`);
  await expect(sev.locator(".severity-reason")).toBeVisible();
  await expect(sev.locator(".severity-reason")).toHaveText(reason);
  await page.addInitScript(() => localStorage.setItem("owasptop10.projector", "1"));
  await page.goto("/v/idor-invoice-id?step=2");
  await expect(page.locator(".site-header .lesson-severity .severity")).toBeVisible();
  // In the bar the reason is still there for screen readers, and in the tooltip.
  await expect(page.locator(".site-header .severity-reason")).toHaveText(reason);
  await expect(page.locator(".site-header .lesson-severity .severity")).toHaveAttribute("title", `Severity ${n} of 5: ${reason}`);
  expect((await page.locator(".site-header").boundingBox())!.height).toBeLessThanOrEqual(64);
});

for (const scheme of ["light", "dark"] as const) {
  test(`in the ${scheme} theme, filled and empty stars have at least 3:1 contrast with the page`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await page.goto("/c/A07");
    const ratio = await page.evaluate(() => {
      const rgb = (s: string) => (s.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
      const lum = ([r, g, b]: number[]) => {
        const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
      };
      const cr = (a: string, b: string) => {
        const [x, y] = [lum(rgb(a)), lum(rgb(b))];
        return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
      };
      const bg = getComputedStyle(document.body).backgroundColor;
      const on = getComputedStyle(document.querySelector(".star-on path")!).fill;
      const off = getComputedStyle(document.querySelector(".star:not(.star-on) path")!).stroke;
      return { on: cr(on, bg), off: cr(off, bg) };
    });
    expect(ratio.on, "filled").toBeGreaterThanOrEqual(3);
    expect(ratio.off, "empty outline").toBeGreaterThanOrEqual(3);
  });
}
