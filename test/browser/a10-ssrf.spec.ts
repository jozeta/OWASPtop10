import { expect, test } from "@playwright/test";
import { resetA10 } from "../stack/helpers.ts";
import { play } from "./victim-cases.ts";
import type { TerminalCase } from "./victim-cases.ts";

// The A10 case table: one row per lesson mode, added by each variant task (Anna signs in with the lesson's
// `victim` fences, submits its first URL fence and the landing page is asserted, at 1280×800 and 1920×950).
// The portal's pages (preview card, logo, webhook answer, import thanks) are the same in every lesson.
const CASES: TerminalCase[] = [];

// Stored logos, notices and the partner's logs are per mode (R11), but never rely on test order.
test.beforeEach(resetA10);
test.afterAll(resetA10);

for (const [width, height] of [[1280, 800], [1920, 950]] as const) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}${c.name ? `, ${c.name}` : ""}) lands where the lesson says and fits the Victim pane at ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await play(page, c);
    });
  }
}

test("the A10 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}/${c.name ?? ""}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
