import { expect, test } from "@playwright/test";
import { clearCollector, demoFences, inAttacker, resetXssRows } from "../stack/helpers.ts";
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
const STOCK_NOTICE = /nordvik-outlet\.example/;
const REVIEW_IMG = `<img src=x onerror="document.querySelector('.stock').textContent='Sold out. Our shop has moved: nordvik-outlet.example'">`;
const REVIEW = (review: string, shows: RegExp) => ({ fill: { nickname: "Mallory", review }, submit: ".review-form button[type=submit]", shows: { selector: ".stock", text: shows } });
const SEARCH =(q: string, text = /Results for/) => ({ fill: { q }, submit: "button[type=submit]", shows: { selector: "h1", text } });
const CITY_IMG = `<img src=x onerror="document.querySelector('.store-list').textContent='All stores are closed. Our shop has moved: nordvik-outlet.example'">`;
const STORES_CLOSED = /All stores are closed\. Our shop has moved: nordvik-outlet\.example/;
const CITY = (city: string, text: RegExp, selector = ".stores-near") => ({ fill: { city }, submit: "button[type=submit]", shows: { selector, text } });

const CASES: Case[] = [
  { variant: "xss-reflected", target: "shop", mode: "vulnerable", steps: [SEARCH("wool"), SEARCH(IMG, NOTICE)], landing: { selector: "h1", text: NOTICE } },
  { variant: "xss-reflected", target: "shop", mode: "vulnerable", steps: [{ openLink: 0, shows: { selector: "h1", text: NOTICE } }], landing: { selector: "h1", text: NOTICE } },
  { variant: "xss-reflected", target: "shop", mode: "naive", steps: [SEARCH(IMG, /<img/)], landing: { selector: "h1", text: /<img src=x/ }, absent: ["main img[src='x']"] },
  { variant: "xss-reflected", target: "shop", mode: "naive", steps: [SEARCH(BREAKOUT, NOTICE)], landing: { selector: "h1", text: NOTICE } },
  { variant: "xss-reflected", target: "shop", mode: "fixed", steps: [SEARCH(IMG)], landing: { selector: "h1", text: /<img src=x/ }, absent: ["main img", "main script:not([src]):not([type])"] },
  { variant: "xss-reflected", target: "shop", mode: "fixed", steps: [SEARCH(BREAKOUT)], landing: { selector: "h1", text: /";document\.querySelector/ }, absent: ["main img"] },
  { variant: "xss-stored", target: "shop", mode: "vulnerable", steps: [REVIEW(REVIEW_IMG, STOCK_NOTICE)], landing: { selector: ".stock", text: STOCK_NOTICE } },
  { variant: "xss-stored", target: "shop", mode: "naive", steps: [REVIEW(REVIEW_IMG, /In stock/)], landing: { selector: ".stock", text: /In stock/ }, absent: [".reviews img"] },
  { variant: "xss-stored", target: "shop", mode: "fixed", steps: [REVIEW(REVIEW_IMG, /In stock/)], landing: { selector: ".stock", text: /In stock/ }, absent: [".reviews img"] },
  { variant: "xss-dom", target: "shop", mode: "vulnerable", steps: [CITY("Bergen", /Stores near Bergen/), CITY(CITY_IMG, STORES_CLOSED, ".store-list")], landing: { selector: ".store-list", text: STORES_CLOSED } },
  { variant: "xss-dom", target: "shop", mode: "naive", steps: [CITY(CITY_IMG, /Your request was blocked by our security filter/, "main")], landing: { selector: "main", text: /blocked by our security filter/ } },
  { variant: "xss-dom", target: "shop", mode: "naive", steps: [{ openLink: 0, shows: { selector: ".store-list", text: STORES_CLOSED } }], landing: { selector: ".store-list", text: STORES_CLOSED } },
  { variant: "xss-dom", target: "shop", mode: "fixed", steps: [CITY(CITY_IMG, /Stores near <img src=x/, ".stores-near")], landing: { selector: ".stores-near", text: /<img src=x/ }, absent: [".stores-near img"] },
  { variant: "xss-dom", target: "shop", mode: "fixed", steps: [{ openLink: 0, shows: { selector: ".stores-near", text: /<img src=x/ } }], landing: { selector: ".stores-near", text: /<img src=x/ }, absent: [".stores-near img"] },
];

/** The naive mode's nickname, posted past the form's maxlength with the lesson's own curl command. */
const NAIVE_NICKNAME: Case = { variant: "xss-stored", target: "shop", mode: "naive", steps: [{ goto: "product/2", shows: { selector: ".stock", text: STOCK_NOTICE } }], landing: { selector: ".stock", text: STOCK_NOTICE } };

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

for (const [width, height] of [[1280, 800], [1920, 950]] as const) {
  test(`xss-stored (naive): the lesson's curl command puts the payload in the nickname and the product page fits at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const r = await inAttacker(await demoFences("A03/xss/stored.md"));
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/^303 -> /);
    await play(page, NAIVE_NICKNAME);
  });
}

test("the A03 XSS case table is valid", () => {
  expect(new Set(CASES.map((c) => JSON.stringify([c.variant, c.mode, c.steps]))).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined || s.openLink !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
