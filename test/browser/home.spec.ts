import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

import { loadCatalog } from "../../presenter/src/content/load.ts";

const { version } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };
/** The categories with lessons to show, as their cards label them: a new category going live needs no edit here. */
const LIVE = (await loadCatalog(new URL("../../content", import.meta.url).pathname, { collector: "127.0.0.1:8091" })).filter((c) => c.shown.length > 0).map((c) => c.label);

test("home shows the five labs' fifty categories, the ones with lessons live, and the version", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("ol.cats > li.cat")).toHaveCount(50);
  expect(LIVE.length).toBeGreaterThanOrEqual(14);
  await expect(page.locator("li.cat-live")).toHaveCount(LIVE.length);
  await expect(page.locator("li.cat-live .cat-id")).toHaveText(LIVE);
  await expect(page.locator("footer.site-footer")).toContainText(`v${version}`);
});

for (const width of [375, 1280]) {
  test(`at ${width} px, the home page is The Broken Lab, with the 2021 lab, the 2025 lab, the API Security lab, the LLM lab and the CI/CD lab, each a section above its grid`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await expect(page.locator(".site-header .brand")).toHaveText("The Broken Lab");
    await expect(page).toHaveTitle("Labs · The Broken Lab");
    await expect(page.locator("section.lab")).toHaveCount(5);
    const hero = await page.locator(".hero").boundingBox();
    let above = hero!.y + hero!.height - 1;
    for (const [id, title, edition] of [
      ["owasp-top10-2021", "OWASP Top 10 lab", "2021 edition"],
      ["owasp-top10-2025", "OWASP Top 10:2025 lab", "2025 edition"],
      ["owasp-api-top10-2023", "OWASP API Security Top 10 lab", "2023 edition"],
      ["owasp-llm-top10-2025", "OWASP Top 10 for LLM Applications lab", "2025 edition"],
      ["owasp-cicd-top10", "OWASP Top 10 CI/CD Security Risks lab", "2022 edition"],
    ] as const) {
      const lab = page.locator(`section.lab#lab-${id}`);
      await expect(lab.getByRole("heading", { level: 2, name: title })).toBeVisible();
      await expect(lab.locator(".lab-edition")).toHaveText(edition);
      await expect(page.getByRole("region", { name: title, exact: true })).toHaveCount(1);
      const head = await lab.locator(".lab-head").boundingBox();
      const grid = await lab.locator("ol.cats").boundingBox();
      expect(head!.y, `${id}: the section heading is under what comes before it`).toBeGreaterThanOrEqual(above);
      expect(head!.y + head!.height, `${id}: and above its grid`).toBeLessThanOrEqual(grid!.y + 1);
      await expect(lab.locator("ol.cats > li.cat")).toHaveCount(10);
      above = grid!.y + grid!.height - 1;
    }
    await expect(page.locator("section.lab#lab-owasp-top10-2025 li.cat .cat-id").first()).toHaveText("A01:2025");
    await expect(page.locator("section.lab#lab-owasp-api-top10-2023 li.cat .cat-id").first()).toHaveText("API1:2023");
    await expect(page.locator("section.lab#lab-owasp-api-top10-2023 li.cat .cat-id").last()).toHaveText("API10:2023");
    await expect(page.locator("section.lab#lab-owasp-llm-top10-2025 li.cat .cat-id").first()).toHaveText("LLM01:2025");
    await expect(page.locator("section.lab#lab-owasp-llm-top10-2025 li.cat .cat-id").last()).toHaveText("LLM10:2025");
    await expect(page.locator("section.lab#lab-owasp-cicd-top10 li.cat .cat-id").first()).toHaveText("CICD-SEC-1");
    await expect(page.locator("section.lab#lab-owasp-cicd-top10 li.cat .cat-id").last()).toHaveText("CICD-SEC-10");
    await expect(page.locator(".more-labs")).toHaveCount(0);
    await expect(page.getByText("More labs are on the way.")).toHaveCount(0);
    await expect(page.locator("footer.site-footer")).toContainText("The Broken Lab · v");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}

test("home does not scroll sideways at 375 px", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/");
  await expect(page.locator("ol.cats > li.cat")).toHaveCount(50);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
