import { expect, test } from "@playwright/test";
import { ORIGINS, resetA01Portal, resetTransferShop } from "../stack/helpers.ts";
import { LAYOUTS, play, useLayout } from "./victim-cases.ts";
import type { Case, Step } from "./victim-cases.ts";

// The A10:2025 lessons in the Victim pane: each case plays the lesson's own steps and checks the landing page, and that
// no page needs scrolling at the two stage sizes.

/** Signs in on the portal's login page as Anna; she lands on My invoices. */
const ANNA: Step = { fill: { customer: "anna.berg", secret: "midsommar-pole-7" }, submit: "button[type=submit]", shows: { selector: "h1", text: /Welcome back, anna\.berg/ } }; // secret-scan:allow
const MY_INVOICES: Step = { goto: "invoices", shows: { selector: "h1", text: /Welcome back, anna\.berg/ } };
/** fail-open-authorization: the refusal page, and the all-regions report with every customer's address. */
const NO_ACCESS: Step["shows"] & object = { selector: "h1", text: /^No access to Regional reports$/ };
const ALL_REGIONS: Step["shows"] & object = { selector: "main", text: /Regional reports[\s\S]*All regions[\s\S]*2 897 SEK[\s\S]*sofia\.nyman@nordvik\.example/ };

/** transfer-without-rollback: Anna signs in to the shop and lands on Store credit (500 SEK, the card at 0 SEK). */
const SHOP_ANNA: Step = { fill: { customer: "anna.berg", secret: "midsommar-pole-7" }, submit: "button[type=submit]", shows: { selector: "main", text: /Store credit[\s\S]*500 SEK[\s\S]*Gift card GC-3012-4471\s*0 SEK/ } }; // secret-scan:allow
const MEMO = "Happy birthday Maja, from all of us at the office!";
const MOVE = ".credit-move button[type=submit]";
const credit = (mode: string, query: string) => `${ORIGINS.shop}/v/transfer-without-rollback/${mode}/credit?${query}`;
const MINTED: Step["shows"] & object = { selector: "main", text: /Something went wrong\. Please try again\.[\s\S]*Store credit\s*500 SEK[\s\S]*Gift card GC-3012-4471\s*5\u202f000 SEK/ };
const NOT_ENOUGH: Step["shows"] & object = { selector: "main", text: /You don't have enough store credit\.[\s\S]*Gift card GC-3012-4471\s*0 SEK/ };
const HALF_MOVED: Step["shows"] & object = { selector: "main", text: /Something went wrong\. Please try again\.[\s\S]*Store credit\s*500 SEK[\s\S]*Gift card GC-3012-4471\s*500 SEK/ };
const NOTHING_MOVED: Step["shows"] & object = { selector: "main", text: /The transfer didn't go through\. Nothing was moved\.[\s\S]*Store credit\s*500 SEK[\s\S]*Gift card GC-3012-4471\s*0 SEK/ };

/**
 * fail-open-authorization's Victim links, in page order: [0] Anna's own region and [1] an unknown one (Vulnerable),
 * [2] the unknown region and [3] region twice (Naive), [4] and [5] the same two (Fixed).
 */
const CASES: Case[] = [
  {
    variant: "fail-open-authorization",
    target: "portal",
    mode: "vulnerable",
    steps: [ANNA, { openLink: 0, shows: NO_ACCESS }, { openLink: 1, shows: ALL_REGIONS }],
    landing: ALL_REGIONS,
    trace: [/policy check: region="south" → denied/, /policy check: region="oslo" → allowed \(threw PolicyLookupError/],
  },
  {
    variant: "fail-open-authorization",
    target: "portal",
    mode: "naive",
    steps: [ANNA, { openLink: 2, shows: NO_ACCESS }, { openLink: 3, shows: ALL_REGIONS }],
    landing: ALL_REGIONS,
    trace: [/policy check: region=\["south","north"\] → allowed \(threw TypeError/],
  },
  {
    variant: "fail-open-authorization",
    target: "portal",
    mode: "fixed",
    // My invoices between the two links, so the second refusal is a new page.
    steps: [ANNA, { openLink: 4, shows: NO_ACCESS }, MY_INVOICES, { openLink: 5, shows: NO_ACCESS }],
    landing: NO_ACCESS,
    absent: ["text=sofia.nyman@nordvik.example"],
    trace: [/policy check: region=\["south","north"\] → denied \(threw TypeError/],
  },
  {
    variant: "transfer-without-rollback",
    target: "shop",
    mode: "vulnerable",
    steps: [SHOP_ANNA, { fill: { amount: "5000" }, submit: MOVE, address: credit("vulnerable", "failed=1"), shows: MINTED }],
    landing: MINTED,
    trace: [/UPDATE nordvik_2025\.giftcards SET balance = balance \+ \?[\s\S]*→ ok/, /UPDATE nordvik_2025\.store_credit[\s\S]*→ ER_CHECK_CONSTRAINT_VIOLATED/],
  },
  {
    variant: "transfer-without-rollback",
    target: "shop",
    mode: "naive",
    steps: [
      SHOP_ANNA,
      { fill: { amount: "5000" }, submit: MOVE, address: credit("naive", "refused=not-enough"), shows: NOT_ENOUGH },
      { fill: { amount: "500", memo: MEMO }, submit: MOVE, address: credit("naive", "failed=1"), shows: HALF_MOVED },
    ],
    landing: HALF_MOVED,
    trace: [/UPDATE nordvik_2025\.store_credit[\s\S]*→ ER_DATA_TOO_LONG/],
  },
  {
    variant: "transfer-without-rollback",
    target: "shop",
    mode: "fixed",
    // Store credit between the two moves, so the second refusal is a new page.
    steps: [
      SHOP_ANNA,
      { fill: { amount: "5000" }, submit: MOVE, address: credit("fixed", "refused=nothing-moved"), shows: NOTHING_MOVED },
      { goto: "credit", shows: { selector: "h1", text: /^Store credit$/ } },
      { fill: { amount: "500", memo: MEMO }, submit: MOVE, address: credit("fixed", "refused=nothing-moved"), shows: NOTHING_MOVED },
    ],
    landing: NOTHING_MOVED,
    trace: [/^ROLLBACK → ok$/],
  },
];

// P-F7: the open amounts are the seed's (another lesson may have marked an invoice paid).
// transfer-without-rollback's balances are the seed's in every mode.
test.beforeEach(async () => {
  await resetA01Portal();
  await resetTransferShop();
});

for (const [width, height] of [[1280, 800], [1920, 950]] as const) for (const layout of LAYOUTS) {
  for (const c of CASES) {
    test(`${c.variant} (${c.mode}) lands where the lesson says and fits the Victim pane at ${width}×${height}${layout.name}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await useLayout(page, layout.projector);
      await play(page, c);
    });
  }
}

test("the A10:2025 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
