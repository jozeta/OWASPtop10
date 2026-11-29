import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };

test("home shows ten categories, A01, A03, A07 and A10 live, and the version", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("ol.cats > li.cat")).toHaveCount(10);
  await expect(page.locator("li.cat-live")).toHaveCount(4);
  await expect(page.locator("li.cat-live .cat-id")).toHaveText(["A01", "A03", "A07", "A10"]);
  await expect(page.locator("footer.site-footer")).toContainText(`v${version}`);
});

test("home does not scroll sideways at 375 px", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/");
  await expect(page.locator("ol.cats > li.cat")).toHaveCount(10);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
