import { expect, test } from "@playwright/test";
import { play } from "./victim-cases.ts";
import type { Case } from "./victim-cases.ts";

/**
 * One table for every A02 lesson: each lesson task adds its rows (Vulnerable, Naive and Fixed), played in
 * the Victim frame with the landing page and the no-scrolling check at 1280×800 and 1920×950, as
 * a03-injection.spec.ts does for A03. Empty until the first lesson lands.
 */
const CASES: Case[] = [];

test("the A02 case table is well formed", () => {
  const seen = new Set<string>();
  for (const c of CASES) {
    const key = `${c.variant}/${c.mode}/${c.landing.selector}`;
    expect(seen.has(key), key).toBe(false);
    seen.add(key);
  }
});

for (const c of CASES) {
  test(`${c.variant} ${c.mode}`, async ({ page }) => {
    await play(page, c);
  });
}
