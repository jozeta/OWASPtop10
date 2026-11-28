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
const NOTICE = /nordvik-outlet\.example/;
const IMG = `<img src=x onerror="document.querySelector('h1').textContent='Our shop has moved: nordvik-outlet.example'">`;
const BREAKOUT = `";document.querySelector('h1').textContent='Our shop has moved: nordvik-outlet.example';//`;
const SEARCH = (q: string, text = /Results for/) => ({ fill: { q }, submit: "button[type=submit]", shows: { selector: "h1", text } });

const CASES: Case[] = [
  { variant: "xss-reflected", target: "shop", mode: "vulnerable", steps: [SEARCH("wool"), SEARCH(IMG, NOTICE)], landing: { selector: "h1", text: NOTICE } },
  { variant: "xss-reflected", target: "shop", mode: "vulnerable", steps: [{ openLink: 0, shows: { selector: "h1", text: NOTICE } }], landing: { selector: "h1", text: NOTICE } },
  { variant: "xss-reflected", target: "shop", mode: "naive", steps: [SEARCH(IMG, /<img/)], landing: { selector: "h1", text: /<img src=x/ }, absent: ["main img[src='x']"] },
  { variant: "xss-reflected", target: "shop", mode: "naive", steps: [SEARCH(BREAKOUT, NOTICE)], landing: { selector: "h1", text: NOTICE } },
  { variant: "xss-reflected", target: "shop", mode: "fixed", steps: [SEARCH(IMG)], landing: { selector: "h1", text: /<img src=x/ }, absent: ["main img", "main script:not([src]):not([type])"] },
  { variant: "xss-reflected", target: "shop", mode: "fixed", steps: [SEARCH(BREAKOUT)], landing: { selector: "h1", text: /";document\.querySelector/ }, absent: ["main img"] },
];

/** A demo leaves reviews, support messages and collector lines behind: clean up around each test. */
test.beforeEach(async () => {
  await resetXssRows();
  await clearCollector();
});
test.afterEach(resetXssRows);

for (const [width, height] of [[1280, 800], [1920, 950]] as const) {
  for (const [i, c] of CASES.entries()) {
    test(`${c.variant} (${c.mode}) case ${i + 1} lands where the lesson says and fits the Victim pane at ${width}×${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await play(page, c);
    });
  }
}

test("the A03 XSS case table is valid", () => {
  expect(new Set(CASES.map((c) => JSON.stringify([c.variant, c.mode, c.steps]))).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined || s.openLink !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
