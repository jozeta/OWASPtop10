import { expect, test } from "@playwright/test";
import { inAttacker, resetA07Portal } from "../stack/helpers.ts";
import { play } from "./victim-cases.ts";
import type { TerminalCase } from "./victim-cases.ts";

/**
 * The A07 lessons, one row per case: the attacker box's commands (`attacker`), the steps in the
 * Victim frame, then the lesson's follow-up fences (`afterwards`). Each lesson adds its rows.
 */
const CASES: TerminalCase[] = [];

// The lessons change portal rows and add codes and tokens: never rely on test order.
test.beforeEach(resetA07Portal);

for (const [width, height] of [[1280, 800], [1920, 950]] as const) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}${c.name ? `, ${c.name}` : ""}) lands where the lesson says and fits the Victim pane at ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      if (c.attacker) {
        const r = await inAttacker(c.attacker.run);
        expect(r.code, r.stderr).toBe(0);
        expect(r.stdout).toMatch(c.attacker.prints);
      }
      await play(page, c);
      if (c.afterwards) {
        const r = await inAttacker(c.afterwards.run);
        expect(r.code, r.stderr).toBe(0);
        expect(r.stdout).toMatch(c.afterwards.prints);
      }
    });
  }
}

test("the A07 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}/${c.name ?? ""}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
