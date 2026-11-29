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

for (const width of [375, 1280]) {
  test(`at ${width} px, the home page is The Broken Lab, with the OWASP Top 10 lab as a section above its grid and a slot for more labs`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await expect(page.locator(".site-header .brand")).toHaveText("The Broken Lab");
    await expect(page).toHaveTitle("Labs · The Broken Lab");
    const lab = page.locator("section.lab#lab-owasp-top10-2021");
    await expect(lab.getByRole("heading", { level: 2, name: "OWASP Top 10 lab" })).toBeVisible();
    await expect(lab.locator(".lab-edition")).toHaveText("2021 edition");
    await expect(page.getByRole("region", { name: "OWASP Top 10 lab" })).toHaveCount(1);
    const head = await lab.locator(".lab-head").boundingBox();
    const grid = await lab.locator("ol.cats").boundingBox();
    const hero = await page.locator(".hero").boundingBox();
    expect(head!.y, "the section heading is under the hero").toBeGreaterThanOrEqual(hero!.y + hero!.height - 1);
    expect(head!.y + head!.height, "and above its grid").toBeLessThanOrEqual(grid!.y + 1);
    await expect(lab.locator("ol.cats > li.cat")).toHaveCount(10);
    const more = page.locator(".more-labs");
    await expect(more).toHaveText("More labs are on the way.");
    const slot = await more.boundingBox();
    expect(slot!.y, "the slot is below the grid").toBeGreaterThanOrEqual(grid!.y + grid!.height - 1);
    await expect(page.locator("footer.site-footer")).toContainText("The Broken Lab · v");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}

test("home does not scroll sideways at 375 px", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/");
  await expect(page.locator("ol.cats > li.cat")).toHaveCount(10);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
