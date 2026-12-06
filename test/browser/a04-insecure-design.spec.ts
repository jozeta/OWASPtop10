import { expect, test } from "@playwright/test";
import { demoFence, inAttacker, resetA04Portal, resetA04Shop } from "../stack/helpers.ts";
import { LAYOUTS, play, useLayout } from "./victim-cases.ts";
import type { TerminalCase } from "./victim-cases.ts";

// The A04 case table: one row per lesson mode, added by each lesson task (Tasks 3–9). A row may run the lesson's
// terminal fences first (the sign-in into the mode's jar and the edited checkout), plays its victim and victim-link steps
// in the Victim frame, checks the landing text, and that no page needs scrolling at 1280×800 and 1920×950. `before`
// puts the lesson's data back first (resetA04Shop, or resetA04Portal for the portal lesson).

// client-trusted-price: the lesson's own fences sign Anna in from the attacker box and post the checkout with price=1;
// then she signs in in the Victim pane, lands on her checkout, and her Orders page shows the blanket charged 1 SEK.
const CTP = "A04/price-integrity/client-trusted-price.md";
const ctpFences = async (mode: string, body: string) => [
  await demoFence(CTP, "attacker-terminal", new RegExp(`-c ~/${mode}\\.jar .*/v/client-trusted-price/${mode}/login$`)),
  await demoFence(CTP, "attacker-terminal", new RegExp(`-d '${body.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}' .*/v/client-trusted-price/${mode}/checkout$`)),
];
const CTP_SIGNED_IN = { fill: { customer: "anna.berg", secret: "midsommar-pole-7" }, submit: "button[type=submit]", shows: { selector: "main", text: /Checkout[\s\S]*Wool blanket, fjord blue[\s\S]*Place order/ } }; // secret-scan:allow
const CTP_CHARGED_1 = { selector: "tbody", text: /Wool blanket, fjord blue × 1[\s\S]*Paid by card[\s\S]*(?<![\d\s])1 SEK/ };

// negative-quantity: Anna signs in, lands on her basket (the blanket and the coffee pot, one of each), types −4 for the
// pot and places the order; the order's page is the confirmation: Total −226 SEK, refunded to her card.
const NQ_SIGNED_IN = { fill: { customer: "anna.berg", secret: "midsommar-pole-7" }, submit: "button[type=submit]", shows: { selector: "main", text: /Your basket[\s\S]*Wool blanket, fjord blue[\s\S]*Enamel coffee pot[\s\S]*Place order/ } }; // secret-scan:allow
const NQ_REFUND = { selector: "main", text: /Enamel coffee pot\s*−4\s*379 SEK\s*−1\s516 SEK[\s\S]*Total −226 SEK[\s\S]*We refund 226 SEK to your card\./ };

// coupon-stacking: Anna signs in, lands on her basket (the wool blanket, 1 290 SEK), and applies WELCOME-300 four
// times: four coupon lines and Total 90 SEK.
const CS_SIGNED_IN = { fill: { customer: "anna.berg", secret: "midsommar-pole-7" }, submit: "button[type=submit]", shows: { selector: "main", text: /Your basket[\s\S]*Wool blanket, fjord blue[\s\S]*Total 1\s290 SEK/ } }; // secret-scan:allow
const csApplied = (n: number) => ({
  fill: { coupon: "WELCOME-300" },
  submit: "button[name=apply]",
  shows: { selector: "main", text: new RegExp(`${"Coupon WELCOME-300[\\s\\S]*".repeat(n)}Total ${String(1290 - 300 * n).replace(/(\d)(\d{3})$/, "$1\\s$2")} SEK`) },
});
const CS_LANDING = { selector: "main", text: /(Coupon WELCOME-300\s*−300 SEK[\s\S]*){4}Total 90 SEK/ };

// checkout-step-skip: Anna signs in, lands on her basket, opens Fjordpay's page (her order, awaiting payment) and, without
// paying, opens the confirm page: the order is placed, and her Orders page lists it as Placed · Paid by card.
const CSS_SIGNED_IN = { fill: { customer: "anna.berg", secret: "midsommar-pole-7" }, submit: "button[type=submit]", shows: { selector: "main", text: /Your basket[\s\S]*Wool blanket, fjord blue[\s\S]*Go to payment/ } }; // secret-scan:allow
const CSS_PLACED = { selector: "tbody", text: /Wool blanket, fjord blue × 1\s*Placed\s*Paid by card\s*1\s290 SEK/ };

// points-after-refund: Anna signs in to her Club page (4 120 points), buys one blanket (+1 290 Club points on the order's
// page) and returns it to her card: the Club page says the refund and still shows 5 410 points.
const PAR_SIGNED_IN = { fill: { customer: "anna.berg", secret: "midsommar-pole-7" }, submit: "button[type=submit]", shows: { selector: "main", text: /Nordvik Club[\s\S]*Club points\s*4\s120[\s\S]*Buy now/ } }; // secret-scan:allow
const PAR_LANDING = { selector: "main", text: /Refunded 1\s290 SEK to your card\.[\s\S]*Club points\s*5\s410\s*Tier\s*Silver\s*Store credit\s*0 SEK/ };

// gift-card-race: the lesson's own fences sign Anna in from the attacker box and buy the mittens twice at once; then she
// signs in in the Victim pane and lands on her gift card: 51 SEK, two −449 SEK orders from a 500 SEK card.
const GCR = "A04/race-conditions/gift-card-race.md";
const GCR_LANDING = { selector: "main", text: /Balance\s*51 SEK[\s\S]*Order #\d+\s*−449 SEK[\s\S]*Order #\d+\s*−449 SEK[\s\S]*Loaded\s*\+500 SEK/ };

// reset-host-poisoning: the attacker's curl (the lesson's own fence) mails Erik a genuine reset message whose link starts
// with the collector; Erik opens his mailbox in the Victim pane, the bot clicks the link, Callbacks · vulnerable shows
// his token, reset-loot.py chooses taken-over-4, and the attacker signs in as Erik: "Welcome back, erik.lund".
const RHP = "A04/reset-links/host-header-poisoning.md";
const RHP_POISONED = { selector: "main", text: /Reset your Nordvik password[\s\S]*http:\/\/127\.0\.0\.1:8091\/oob\/vulnerable\/v\/reset-host-poisoning\/vulnerable\/reset\/choose\?token=[0-9a-f]{64}/ };
const RHP_LANDING = { selector: "main", text: /Welcome back, erik\.lund/ };

const CASES: Array<TerminalCase & { before?: () => Promise<void> }> = [
  {
    variant: "reset-host-poisoning",
    target: "portal",
    mode: "vulnerable",
    before: resetA04Portal,
    attacker: { run: [await demoFence(RHP, "attacker-terminal", /oob\/vulnerable' .*\/vulnerable\/reset$/)], prints: /^200$/m },
    steps: [
      { openLink: 0, shows: { selector: "main", text: /Sign in to your mailbox/ } },
      { fill: { secret: "kanelbulle-88" }, submit: "button[type=submit]", shows: RHP_POISONED }, // secret-scan:allow
      { runVictim: 0, shows: RHP_POISONED },
      {
        openAttacker: 0,
        shows: { selector: "tbody", text: /\/oob\/vulnerable\/v\/reset-host-poisoning\/vulnerable\/reset\/choose\?token=[0-9a-f]{64}/ },
        then: async () => {
          const r = await inAttacker([await demoFence(RHP, "attacker-terminal", "reset-loot.py vulnerable")], 10_000);
          expect(r.code, r.stderr).toBe(0);
          expect(r.stdout.trim()).toMatch(/^token [0-9a-f]{8}… → Your password has been changed\.$/);
        },
      },
      { openLink: 1, shows: { selector: "main", text: /Customer name/ } },
      { fill: { customer: "erik.lund", secret: "taken-over-4" }, submit: "button[type=submit]", shows: RHP_LANDING }, // secret-scan:allow
    ],
    landing: RHP_LANDING,
  },
  {
    variant: "gift-card-race",
    target: "shop",
    mode: "vulnerable",
    before: resetA04Shop,
    attacker: {
      run: [
        await demoFence(GCR, "attacker-terminal", /-c ~\/vulnerable\.jar .*\/v\/gift-card-race\/vulnerable\/login$/),
        await demoFence(GCR, "attacker-terminal", /--parallel-immediate -b ~\/vulnerable\.jar/),
      ],
      prints: /^303 http:\/\/10\.68\.0\.11:3000\/v\/gift-card-race\/vulnerable\/giftcard\?order=\d+\n303 http:\/\/10\.68\.0\.11:3000\/v\/gift-card-race\/vulnerable\/giftcard\?order=\d+$/m,
    },
    steps: [{ fill: { customer: "anna.berg", secret: "midsommar-pole-7" }, submit: "button[type=submit]", shows: GCR_LANDING }], // secret-scan:allow
    landing: GCR_LANDING,
  },
  {
    variant: "points-after-refund",
    target: "shop",
    mode: "vulnerable",
    before: resetA04Shop,
    steps: [
      PAR_SIGNED_IN,
      { fill: { qty: "1" }, submit: "button[type=submit]", shows: { selector: "main", text: /Order #\d+[\s\S]*\+1\s290 Club points[\s\S]*Refund to my card/ } },
      { fill: { reason: "Changed my mind" }, submit: "button[name=card]", shows: PAR_LANDING },
    ],
    landing: PAR_LANDING,
  },
  {
    variant: "checkout-step-skip",
    target: "shop",
    mode: "vulnerable",
    before: resetA04Shop,
    steps: [
      CSS_SIGNED_IN,
      { openLink: 0, shows: { selector: "main", text: /Pay with Fjordpay[\s\S]*Order #\d+[\s\S]*Pay 1\s290 SEK/ } },
      { openLink: 1, shows: { selector: "main", text: /Thank you![\s\S]*Order #\d+ is placed\./ } },
      { goto: "orders", shows: CSS_PLACED },
    ],
    landing: CSS_PLACED,
  },
  {
    variant: "coupon-stacking",
    target: "shop",
    mode: "vulnerable",
    before: resetA04Shop,
    steps: [CS_SIGNED_IN, csApplied(1), csApplied(2), csApplied(3), csApplied(4)],
    landing: CS_LANDING,
  },
  {
    variant: "negative-quantity",
    target: "shop",
    mode: "vulnerable",
    before: resetA04Shop,
    steps: [NQ_SIGNED_IN, { fill: { "qty-pot": "-4" }, submit: "button[type=submit]", shows: NQ_REFUND }],
    landing: NQ_REFUND,
  },
  {
    variant: "client-trusted-price",
    target: "shop",
    mode: "vulnerable",
    before: resetA04Shop,
    attacker: { run: await ctpFences("vulnerable", "item=wool-blanket&qty=1&price=1"), prints: /^303 http:\/\/10\.68\.0\.11:3000\/v\/client-trusted-price\/vulnerable\/orders\/\d+$/m },
    steps: [CTP_SIGNED_IN, { goto: "orders", shows: CTP_CHARGED_1 }],
    landing: CTP_CHARGED_1,
  },
];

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

test("the A04 case table is valid", () => {
  expect(new Set(CASES.map((c) => `${c.variant}/${c.mode}/${c.name ?? ""}`)).size).toBe(CASES.length);
  for (const c of CASES) for (const s of c.steps) if (s.submit !== undefined || s.goto !== undefined) expect(s.shows, `${c.variant}/${c.mode}: a page-loading step says what it shows`).toBeDefined();
});
