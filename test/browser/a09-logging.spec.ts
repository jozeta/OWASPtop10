import { expect, test } from "@playwright/test";
import { inAttacker } from "../stack/helpers.ts";
import { LAYOUTS, play, useLayout } from "./victim-cases.ts";
import type { TerminalCase } from "./victim-cases.ts";

// The A09 case table: one row per lesson mode, added by each lesson task (Tasks 3–7). A row may run the lesson's
// terminal fences first (the replayed attack), plays its victim, victim-link and victim-bot steps in the Victim frame,
// checks the landing on Nordvik Ops · Logs (a line, an alert or the empty state), and that no page needs scrolling at
// 1280×800 and 1920×950. `before` empties the lesson's logs first (resetA09Shop, resetA09Portal or resetA09Intranet).
const CASES: Array<TerminalCase & { before?: () => Promise<void> }> = [];

for (const [width, height] of [[1280, 800], [1920, 950]] as const) for (const layout of LAYOUTS) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}${c.name ? `, ${c.name}` : ""}) lands where the lesson says and fits the Victim pane at ${width}×${height}${layout.name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      if (c.before) await c.before();
      if (c.attacker) {
        const r = await inAttacker(c.attacker.run, 10_000);
        expect(r.code, r.stderr).toBe(0);
        expect(r.stdout).toMatch(c.attacker.prints);
      }
      await play(page, c);
      if (c.afterwards) {
        const r = await inAttacker(c.afterwards.run, 10_000);
        expect(r.code, r.stderr).toBe(0);
        expect(r.stdout).toMatch(c.afterwards.prints);
      }
    });
  }
}

test("the A09 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}/${c.name ?? ""}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
