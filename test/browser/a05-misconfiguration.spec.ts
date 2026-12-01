import { expect, test } from "@playwright/test";
import { LAYOUTS, play, useLayout } from "./victim-cases.ts";
import type { TerminalCase } from "./victim-cases.ts";

// The A05 case table: one row per lesson mode, added by each lesson task (Tasks 4 to 11). A row plays the
// lesson's victim, victim-link and attacker-web steps in the Victim frame, checks the landing text, and that no
// page needs scrolling at 1280×800 and 1920×950. Attacker pages are the real collector pages (Task 1's spike:
// Chromium's Local Network Access blocks fetches from pages a Playwright route fulfils).
const CASES: TerminalCase[] = [];

for (const [width, height] of [[1280, 800], [1920, 950]] as const) for (const layout of LAYOUTS) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}${c.name ? `, ${c.name}` : ""}) lands where the lesson says and fits the Victim pane at ${width}×${height}${layout.name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      await play(page, c);
    });
  }
}

test("the A05 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}/${c.name ?? ""}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
