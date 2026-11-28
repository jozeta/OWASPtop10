import { expect, test } from "@playwright/test";
import { resetA01Portal } from "../stack/helpers.ts";
import { play } from "./victim-cases.ts";
import type { Case } from "./victim-cases.ts";

/** One table for the A01 lessons: each variant task adds its rows. Every case starts from the seed. */
const CASES: Case[] = [];

// The lessons change portal rows (passwords, roles, statuses, settings, delegates): never rely on test order.
test.beforeEach(resetA01Portal);

for (const [width, height] of [[1280, 800], [1920, 950]] as const) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}) lands where the lesson says and fits the Victim pane at ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await play(page, c);
    });
  }
}

test("the A01 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
