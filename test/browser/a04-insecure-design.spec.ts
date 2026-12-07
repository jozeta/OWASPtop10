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
const csApplied = (n: number, code = "WELCOME-300") => ({
  fill: { coupon: code },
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

// The Naive and Fixed parts of every lesson, one row per outcome the Demo shows: Naive's refused plain attack, Naive's
// bypass landing, and Fixed refusing the bypass while the honest use still works where the Demo shows it.
const ORDERS_EMPTY = { selector: "main", text: /No orders yet\./ };
const ctpCharged = (sek: RegExp) => ({ selector: "tbody", text: new RegExp(`Wool blanket, fjord blue × 1[\\s\\S]*Paid by card[\\s\\S]*${sek.source}`) });
const CTP_N_1 = ctpCharged(/(?<![\d\s])1 SEK/);
const CTP_F_1290 = ctpCharged(/1\s290 SEK/);
const refusal = (message: string) => ({ selector: "main", text: new RegExp(message.replace(".", "\\.")) });
const NQ_153 = { selector: "main", text: /Enamel coffee pot\s*−3\s*379 SEK\s*−1\s137 SEK[\s\S]*Total 153 SEK/ };
const CS_ONE = { selector: "main", text: /Coupon WELCOME-300\s*−300 SEK[\s\S]*Total 990 SEK/ };
const csRefused = (code: string, message: string) => ({ fill: { coupon: code }, submit: "button[name=apply]", shows: { selector: "main", text: new RegExp(`${message.replace(".", "\\.")}[\\s\\S]*Total 990 SEK`) } });
const CSS_PLACED_PAGE = { selector: "main", text: /Thank you![\s\S]*Order #\d+ is placed\./ };
const cssPay = (link: number) => ({ openLink: link, shows: { selector: "main", text: /Pay with Fjordpay[\s\S]*Order #\d+[\s\S]*Pay 1\s290 SEK/ } });
const cssRefused = (link: number, message: string) => ({ openLink: link, shows: { selector: "main", text: new RegExp(`${message.replace(".", "\\.")}[\\s\\S]*Pay 1\\s290 SEK`) } });
const PAR_BUY = { fill: { qty: "1" }, submit: "button[type=submit]", shows: { selector: "main", text: /Order #\d+[\s\S]*\+1\s290 Club points[\s\S]*Refund to my card/ } };
const parRefund = (button: "card" | "credit", text: RegExp) => ({ fill: { reason: "Changed my mind" }, submit: `button[name=${button}]`, shows: { selector: "main", text } });
const PAR_N_CARD = /Refunded 1\s290 SEK to your card\.\s*1\s290 Club points were taken back\.[\s\S]*Club points\s*4\s120/;
const PAR_N_CREDIT = { selector: "main", text: /Refunded 1\s290 SEK as store credit\.[\s\S]*Club points\s*5\s410\s*Tier\s*Silver\s*Store credit\s*1\s290 SEK/ };
const PAR_F_CREDIT = { selector: "main", text: /Refunded 1\s290 SEK as store credit\.\s*1\s290 Club points were taken back\.[\s\S]*Club points\s*4\s120[\s\S]*Store credit\s*1\s290 SEK/ };
const gcrFence = (match: RegExp) => demoFence(GCR, "attacker-terminal", match);
const GCR_SIGN_IN = { fill: { customer: "anna.berg", secret: "midsommar-pole-7" }, submit: "button[type=submit]" }; // secret-scan:allow
const gcrCard = (balance: string, lines: number, loaded: number) => ({ selector: "main", text: new RegExp(`Balance\\s*${balance} SEK${"[\\s\\S]*Order #\\d+\\s*−449 SEK".repeat(lines)}[\\s\\S]*Loaded\\s*\\+${loaded} SEK`) });
const GCR_N_PLAIN = gcrCard("500", 1, 949);
const GCR_N_BYPASS = gcrCard("51", 3, 949);
// Fixed: exactly one −449 SEK line.
const GCR_F = { selector: "main", text: /^(?![\s\S]*−449 SEK[\s\S]*−449 SEK)[\s\S]*Balance\s*51 SEK[\s\S]*Order #\d+\s*−449 SEK[\s\S]*Loaded\s*\+500 SEK/ };
const rhpFence = (match: RegExp) => demoFence(RHP, "attacker-terminal", match);
const RHP_MAILBOX = { fill: { secret: "kanelbulle-88" }, submit: "button[type=submit]" }; // secret-scan:allow
const RHP_SIGN_IN_MAIL = { selector: "main", text: /Sign in to your mailbox/ };
const RHP_N_POISONED = { selector: "main", text: /http:\/\/127\.0\.0\.1:8082@127\.0\.0\.1:8091\/oob\/naive\/v\/reset-host-poisoning\/naive\/reset\/choose\?token=[0-9a-f]{64}/ };
const RHP_N_LOOT = { selector: "tbody", text: /\/oob\/naive\/v\/reset-host-poisoning\/naive\/reset\/choose\?token=[0-9a-f]{64}/ };
// Fixed: the mailbox outlasts the portal's reset, so older modes' mails may be there; none of them links to /oob/fixed.
const RHP_F_GENUINE = { selector: "main", text: /^(?![\s\S]*\/oob\/fixed)[\s\S]*http:\/\/127\.0\.0\.1:8082\/v\/reset-host-poisoning\/fixed\/reset\/choose\?token=[0-9a-f]{64}/ };

const NAIVE_AND_FIXED: Array<TerminalCase & { before?: () => Promise<void> }> = [
  {
    variant: "client-trusted-price",
    target: "shop",
    mode: "naive",
    name: "edited price refused",
    before: resetA04Shop,
    attacker: { run: await ctpFences("naive", "item=wool-blanket&qty=1&price=1"), prints: /^400 $/m },
    steps: [CTP_SIGNED_IN, { goto: "orders", shows: ORDERS_EMPTY }],
    landing: ORDERS_EMPTY,
  },
  {
    variant: "client-trusted-price",
    target: "shop",
    mode: "naive",
    name: "edited total",
    before: resetA04Shop,
    attacker: { run: await ctpFences("naive", "item=wool-blanket&qty=1&price=1290&total=1"), prints: /^303 http:\/\/10\.68\.0\.11:3000\/v\/client-trusted-price\/naive\/orders\/\d+$/m },
    steps: [CTP_SIGNED_IN, { goto: "orders", shows: CTP_N_1 }],
    landing: CTP_N_1,
  },
  {
    variant: "client-trusted-price",
    target: "shop",
    mode: "fixed",
    before: resetA04Shop,
    attacker: { run: await ctpFences("fixed", "item=wool-blanket&qty=1&price=1290&total=1"), prints: /^303 http:\/\/10\.68\.0\.11:3000\/v\/client-trusted-price\/fixed\/orders\/\d+$/m },
    steps: [CTP_SIGNED_IN, { goto: "orders", shows: CTP_F_1290 }],
    landing: CTP_F_1290,
  },
  {
    variant: "negative-quantity",
    target: "shop",
    mode: "naive",
    name: "−4 refused",
    before: resetA04Shop,
    steps: [NQ_SIGNED_IN, { fill: { "qty-pot": "-4" }, submit: "button[type=submit]", shows: refusal("The order total can't be negative.") }],
    landing: refusal("The order total can't be negative."),
  },
  {
    variant: "negative-quantity",
    target: "shop",
    mode: "naive",
    name: "−3 placed",
    before: resetA04Shop,
    steps: [NQ_SIGNED_IN, { fill: { "qty-pot": "-3" }, submit: "button[type=submit]", shows: NQ_153 }],
    landing: NQ_153,
  },
  {
    variant: "negative-quantity",
    target: "shop",
    mode: "fixed",
    before: resetA04Shop,
    steps: [NQ_SIGNED_IN, { fill: { "qty-pot": "-3" }, submit: "button[type=submit]", shows: refusal("Quantities are 0 to 10.") }],
    landing: refusal("Quantities are 0 to 10."),
  },
  {
    variant: "coupon-stacking",
    target: "shop",
    mode: "naive",
    name: "same code refused",
    before: resetA04Shop,
    steps: [CS_SIGNED_IN, csApplied(1), csRefused("WELCOME-300", "WELCOME-300 is already applied.")],
    landing: CS_ONE,
  },
  {
    variant: "coupon-stacking",
    target: "shop",
    mode: "naive",
    name: "refused, then other spellings",
    before: resetA04Shop,
    // As the lesson plays it: the refusal page is at basket/coupon, and the next code is typed there.
    steps: [CS_SIGNED_IN, csApplied(1), csRefused("WELCOME-300", "WELCOME-300 is already applied."), csApplied(2, "welcome-300"), csApplied(3, "Welcome-300"), csApplied(4, "wELCOME-300")],
    landing: CS_LANDING,
  },
  {
    variant: "coupon-stacking",
    target: "shop",
    mode: "fixed",
    before: resetA04Shop,
    steps: [CS_SIGNED_IN, csApplied(1), csRefused("welcome-300", "This coupon is already applied.")],
    landing: CS_ONE,
  },
  {
    variant: "checkout-step-skip",
    target: "shop",
    mode: "naive",
    name: "no flag refused",
    before: resetA04Shop,
    steps: [CSS_SIGNED_IN, cssPay(2), cssRefused(3, "Your payment was not completed.")],
    landing: refusal("Your payment was not completed."),
  },
  {
    variant: "checkout-step-skip",
    target: "shop",
    mode: "naive",
    name: "status=paid",
    before: resetA04Shop,
    steps: [CSS_SIGNED_IN, cssPay(2), { openLink: 4, shows: CSS_PLACED_PAGE }, { goto: "orders", shows: CSS_PLACED }],
    landing: CSS_PLACED,
  },
  {
    variant: "checkout-step-skip",
    target: "shop",
    mode: "fixed",
    before: resetA04Shop,
    steps: [CSS_SIGNED_IN, cssPay(5), cssRefused(6, "We haven't received your payment yet."), { fill: { cardnumber: "4111 1111 1111 1111" }, submit: "button[type=submit]", shows: CSS_PLACED_PAGE }],
    landing: CSS_PLACED_PAGE,
  },
  {
    variant: "points-after-refund",
    target: "shop",
    mode: "naive",
    name: "card refund, then store credit",
    before: resetA04Shop,
    steps: [PAR_SIGNED_IN, PAR_BUY, parRefund("card", PAR_N_CARD), PAR_BUY, parRefund("credit", PAR_N_CREDIT.text)],
    landing: PAR_N_CREDIT,
  },
  {
    variant: "points-after-refund",
    target: "shop",
    mode: "fixed",
    before: resetA04Shop,
    steps: [PAR_SIGNED_IN, PAR_BUY, parRefund("credit", PAR_F_CREDIT.text)],
    landing: PAR_F_CREDIT,
  },
  {
    variant: "gift-card-race",
    target: "shop",
    mode: "naive",
    name: "one jar, 409",
    before: resetA04Shop,
    attacker: {
      run: [await gcrFence(/-c ~\/naive\.jar .*\/v\/gift-card-race\/naive\/login$/), await gcrFence(/--parallel-immediate -b ~\/naive\.jar/)],
      prints: /^(?=[\s\S]*^303 http:\/\/10\.68\.0\.11:3000\/v\/gift-card-race\/naive\/giftcard\?order=\d+$)(?=[\s\S]*^409 $)/m,
    },
    steps: [{ ...GCR_SIGN_IN, shows: GCR_N_PLAIN }],
    landing: GCR_N_PLAIN,
  },
  {
    variant: "gift-card-race",
    target: "shop",
    mode: "naive",
    name: "two sessions",
    before: resetA04Shop,
    attacker: {
      run: [
        await gcrFence(/-c ~\/naive\.jar .*\/v\/gift-card-race\/naive\/login$/),
        await gcrFence(/--parallel-immediate -b ~\/naive\.jar/),
        await gcrFence(/-c ~\/naive-2\.jar /),
        await gcrFence(/for j in naive naive-2/),
      ],
      prints: /^409 $[\s\S]*^303 .+\n303 .+$/m,
    },
    steps: [{ ...GCR_SIGN_IN, shows: GCR_N_BYPASS }],
    landing: GCR_N_BYPASS,
  },
  {
    variant: "gift-card-race",
    target: "shop",
    mode: "fixed",
    before: resetA04Shop,
    attacker: {
      run: [await gcrFence(/for j in fixed fixed-2; do curl -s -o \/dev\/null -c/), await gcrFence(/for j in fixed fixed-2; do curl -s -b/)],
      prints: /^(?=[\s\S]*^303 http:\/\/10\.68\.0\.11:3000\/v\/gift-card-race\/fixed\/giftcard\?order=\d+$)(?=[\s\S]*^402 $)/m,
    },
    steps: [{ ...GCR_SIGN_IN, shows: GCR_F }],
    landing: GCR_F,
  },
  {
    variant: "reset-host-poisoning",
    target: "portal",
    mode: "naive",
    name: "userinfo header",
    before: resetA04Portal,
    attacker: { run: [await rhpFence(/Forwarded-Host: [^@']*\/oob\/naive' /), await rhpFence(/8082@.*oob\/naive' .*\/naive\/reset$/)], prints: /^200\n200$/m },
    steps: [
      { openLink: 2, shows: RHP_SIGN_IN_MAIL },
      { ...RHP_MAILBOX, shows: RHP_N_POISONED },
      { runVictim: 0, shows: RHP_N_POISONED },
      {
        openAttacker: 0,
        shows: RHP_N_LOOT,
        then: async () => {
          const r = await inAttacker(["/opt/tools/reset-loot.py naive taken-over-4"], 10_000); // secret-scan:allow
          expect(r.code, r.stderr).toBe(0);
          expect(r.stdout.trim()).toMatch(/^token [0-9a-f]{8}… → Your password has been changed\.$/);
        },
      },
    ],
    landing: RHP_N_LOOT,
  },
  {
    variant: "reset-host-poisoning",
    target: "portal",
    mode: "fixed",
    before: resetA04Portal,
    attacker: { run: [await rhpFence(/8082@.*oob\/fixed' .*\/fixed\/reset$/)], prints: /^200$/m },
    steps: [{ openLink: 3, shows: RHP_SIGN_IN_MAIL }, { ...RHP_MAILBOX, shows: RHP_F_GENUINE }],
    landing: RHP_F_GENUINE,
    collector: { none: /\/oob\/fixed\// },
  },
];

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
  ...NAIVE_AND_FIXED,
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
