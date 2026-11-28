import { expect, test } from "@playwright/test";
import { clearCollector, resetXssRows } from "../stack/helpers.ts";
import { play } from "./victim-cases.ts";
import type { Case } from "./victim-cases.ts";

/**
 * One table for the A03 XSS lessons: each variant task adds its rows. A case plays its steps in the
 * Victim frame (as the presenter does, including opening a crafted link or having the victim bot
 * act), checks the landing page and the attacker's collector, and that no page needs scrolling at
 * the two stage sizes.
 */
const CASES: Case[] = [];

/** A demo leaves reviews, support messages and collector lines behind: clean up around each test. */
test.beforeEach(async () => {
  await resetXssRows();
  await clearCollector();
});
test.afterEach(resetXssRows);

for (const [width, height] of [[1280, 800], [1920, 950]] as const) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}) lands where the lesson says and fits the Victim pane at ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await play(page, c);
    });
  }
}

test("the A03 XSS case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined || s.openLink !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
