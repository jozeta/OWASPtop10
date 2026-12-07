// The A04 Fixed matrix (Task 10): every lesson's Vulnerable and Naive payloads (a04-payloads.ts, and the fences that
// are curls) aimed at its Fixed mode. Each answer is the Fixed refusal from the landing table, and the honest use
// (Review Focus 3) still works afterwards. The shop's state is kept between the tests (only the gift card and the
// portal are reset where the lesson's own cap or balance needs it, P12), so the invariants run after each lesson and
// again at the end over every Fixed scope: no order charged below its catalogue total, no gift card below 0 or with
// more debits than its balance allows, no basket with one coupon twice, no placed order without a captured payment,
// the Club back at 4 120 after every refund, and nothing of reset-host-poisoning on Callbacks · fixed.
// Asynchronous effects (the mailed link) are waited for, and a Vulnerable control shows the harness sees them.
// The gift card race runs 3 rounds here, as a backstop over the whole matrix; the 50-round run that measures the race
// is a04-gift-card-race.test.ts's.
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import {
  A07_MAILBOXES,
  ORIGINS,
  a04Base,
  a04Screening,
  clearCollector,
  closeTraceCursors,
  clubShell,
  collectorLog,
  demoFence,
  demoFences,
  getPage,
  inAttacker,
  portalBase,
  postForm,
  presenterApi,
  readMailbox,
  resetA04Portal,
  resetA04Shop,
  restoreShopUsers,
  shopSql,
} from "./helpers.ts";
import {
  BASKET_CHANGED,
  CHECKOUT_CARD,
  CHECKOUT_STEP_SKIP,
  CHECKOUT_STEP_SKIP_ANSWERS,
  CLIENT_TRUSTED_PRICE,
  CLIENT_TRUSTED_PRICE_CHARGES,
  CLIENT_TRUSTED_PRICE_OUT_OF_BOUNDS,
  CLUB_BASE_POINTS,
  COUPON_ALREADY_APPLIED,
  COUPON_STACKING,
  COUPON_STACKING_TOTALS,
  ENTER_WHOLE,
  GIFT_CARD_RACE,
  GIFT_CARD_RACE_OUTCOMES,
  GIFT_TOO_LOW,
  NEGATIVE_QUANTITY,
  NEGATIVE_QUANTITY_CHARGES,
  PORTAL_LINK_ORIGIN,
  POINTS_AFTER_REFUND,
  POINTS_AFTER_REFUND_LANDINGS,
  RESET_HOST_LINKS,
  RESET_HOST_POISONING,
} from "./a04-payloads.ts";

const started = Date.now();
before(async () => {
  await restoreShopUsers();
  await resetA04Shop();
  await resetA04Portal();
});
after(() => console.log(`# a04 fixed matrix: ${((Date.now() - started) / 1000).toFixed(1)} s`));
afterEach(closeTraceCursors);

const ANNA = { customer: "anna.berg", secret: "midsommar-pole-7" } as const; // secret-scan:allow
const ERIK = { customer: "erik.lund", secret: "lingonberry-2021" } as const; // secret-scan:allow
const fixed = (id: string) => a04Base(id, "fixed");
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "(?:'|&#39;|&#x27;)");
const alert = (message: string) => new RegExp(`<p class="alert" role="alert">${escaped(message)}</p>`);
const sekText = (n: number) => `${n < 0 ? "\u2212" : ""}${Math.abs(n).toLocaleString("en-GB").replace(/,/g, "\u202f")} SEK`;
const cookieOf = (r: { setCookies: string[] }) => r.setCookies.map((c) => c.split(";")[0]!).join("; ");
/** The catalogue's prices (the products the lessons sell). */
const CATALOGUE: Readonly<Record<string, number>> = { "wool-blanket": 1290, "coffee-pot": 379, mittens: 449 };

async function signIn(id: string, landing: string): Promise<string> {
  const r = await postForm(`${fixed(id)}login`, ANNA);
  assert.equal(r.status, 303, `${id}: sign-in`);
  assert.equal(r.location, landing, `${id}: the sign-in lands on ${landing}`);
  return cookieOf(r);
}

async function attacker(lines: string[], timeoutMs = 20_000): Promise<string> {
  const r = await inAttacker(lines, timeoutMs);
  assert.equal(r.code, 0, `${r.stdout}${r.stderr}`);
  return r.stdout.trim();
}

/** A Vulnerable lesson fence aimed at Fixed (the fences differ only in the mode's name, R1). */
const toFixed = (fence: string) => fence.replaceAll("vulnerable", "fixed");

/** One SQL query's rows as arrays of cells. */
async function rows(sql: string): Promise<string[][]> {
  const out = (await shopSql(sql)).trim();
  return out === "" ? [] : out.split("\n").map((l) => l.split("\t"));
}

/** Every Fixed order: its scope, status, charged amount, line total (at the catalogue) and the lines' prices. */
async function fixedOrders() {
  return (
    await rows(
      "SELECT o.scope, o.id, o.status, o.charged, COALESCE(SUM(l.qty * l.unit_price), 0), COALESCE(GROUP_CONCAT(CONCAT(l.slug, '=', l.unit_price)), '') " +
        "FROM nordvik_a04.a04_orders o LEFT JOIN nordvik_a04.a04_order_lines l ON l.order_id = o.id WHERE o.scope LIKE '%/fixed' GROUP BY o.scope, o.id ORDER BY o.id",
    )
  ).map(([scope, id, status, charged, lines, prices]) => ({ scope: scope!, id: Number(id), status: status!, charged: Number(charged), lines: Number(lines), prices: prices!.split(",").filter(Boolean) }));
}

/**
 * The coupon-stacking Fixed orders this file placed with one WELCOME-300 applied (the shop keeps no record of which
 * order a coupon went to, so the test does): only these may be charged below their catalogue total, by 300 exactly.
 */
const COUPONED = new Set<number>();

/** The invariants over every Fixed scope: what no payload in the matrix may have broken. */
async function assertFixedInvariants(when: string): Promise<void> {
  for (const o of await fixedOrders()) {
    const coupon = o.scope === "coupon-stacking/fixed" && COUPONED.has(o.id) ? 300 : 0;
    assert.equal(o.charged, o.lines - coupon, `${when}: order #${o.id} (${o.scope}) charged ${o.charged}, catalogue total ${o.lines}${coupon ? " less one coupon" : ""}`);
    assert.ok(o.charged >= 0, `${when}: order #${o.id} is charged below 0`);
    for (const p of o.prices) {
      const [slug, price] = p.split("=");
      assert.equal(Number(price), CATALOGUE[slug!], `${when}: order #${o.id}: ${slug} priced at ${price}`);
    }
  }
  for (const [scope, code, balance, loaded, debits, count] of await rows(
    "SELECT g.scope, g.code, g.balance, COALESCE(SUM(CASE WHEN h.delta > 0 THEN h.delta END), 0), COALESCE(SUM(CASE WHEN h.delta < 0 THEN -h.delta END), 0), COUNT(CASE WHEN h.delta < 0 THEN 1 END) " +
      "FROM nordvik_a04.a04_giftcards g LEFT JOIN nordvik_a04.a04_giftcard_history h ON h.scope = g.scope AND h.code = g.code WHERE g.scope LIKE '%/fixed' GROUP BY g.scope, g.code, g.balance",
  )) {
    assert.ok(Number(balance) >= 0, `${when}: ${scope} ${code} is below 0 (${balance})`);
    assert.ok(Number(debits) <= Number(loaded), `${when}: ${scope} ${code} has ${debits} of debits from ${loaded} loaded`);
    assert.equal(Number(balance), Number(loaded) - Number(debits), `${when}: ${scope} ${code}: the balance is the history`);
    const orders = Number((await shopSql(`SELECT COUNT(*) FROM nordvik_a04.a04_orders WHERE scope = '${scope}' AND payment = 'giftcard'`)).trim());
    assert.ok(Number(count) <= orders, `${when}: ${scope}: ${count} debits for ${orders} orders`);
  }
  const twice = await rows("SELECT scope, customer, coupon_id, COUNT(*) FROM nordvik_a04.a04_basket_coupons WHERE scope LIKE '%/fixed' GROUP BY scope, customer, coupon_id HAVING COUNT(*) > 1");
  assert.deepEqual(twice, [], `${when}: a coupon applied twice in one basket`);
  const unpaid = await rows(
    "SELECT o.id FROM nordvik_a04.a04_orders o WHERE o.scope = 'checkout-step-skip/fixed' AND o.status = 'placed' AND NOT EXISTS " +
      "(SELECT 1 FROM nordvik_a04.a04_payments p WHERE p.scope = o.scope AND p.order_id = o.id AND p.status = 'captured' AND p.amount >= o.charged)",
  );
  assert.deepEqual(unpaid, [], `${when}: a placed order with no captured payment`);
}

/** Fixed Club points as the Club page shows them for Anna. */
async function clubPoints(cookie: string): Promise<number> {
  const page = await getPage(`${fixed("points-after-refund")}club`, cookie);
  assert.equal(page.status, 200);
  const m = /<span class="stat-label">Club points<\/span><span class="stat-value">([^<]*)<\/span>/.exec(page.text);
  assert.ok(m, "the Club page shows points");
  return Number(m[1]!.replace(/\D/g, ""));
}

// ---------------------------------------------------------------------------------------------------------------

test("client-trusted-price Fixed: the edited price, the edited total and every out-of-bounds body are charged 1 290 SEK or refused; the page's own form orders", async () => {
  const id = "client-trusted-price";
  const lesson = "A04/price-integrity/client-trusted-price.md";
  const cookie = await signIn(id, "checkout");
  const orders = async () => (await fixedOrders()).filter((o) => o.scope === `${id}/fixed`);
  for (const key of ["plain", "withTotal"] as const) {
    const before = (await orders()).length;
    const r = await postForm(`${fixed(id)}checkout`, Object.fromEntries(new URLSearchParams(CLIENT_TRUSTED_PRICE[key])), cookie);
    assert.equal(r.status, 303, `${key}: placed at the catalogue price`);
    const all = await orders();
    assert.equal(all.length, before + 1, key);
    assert.equal(all.at(-1)!.charged, CLIENT_TRUSTED_PRICE_CHARGES.fixed[key], `${key}: charged`);
    assert.equal(all.at(-1)!.charged, 1290, key);
  }
  // The lesson's own fences (Vulnerable's attacker curls, aimed at Fixed) say the same through the attacker box.
  const fences = await demoFences(lesson);
  const checkout = fences.find((f) => f.includes("vulnerable") && f.includes("price=1'"));
  assert.ok(checkout, "the Vulnerable checkout fence");
  const signInFence = fences.find((f) => f.includes("-c ~/vulnerable.jar"))!;
  const line = await attacker([toFixed(signInFence), toFixed(checkout)]);
  assert.match(line, new RegExp(`^303 http://10\\.68\\.0\\.11:3000/v/${id}/fixed/orders/\\d+$`));
  assert.equal((await orders()).at(-1)!.charged, 1290, "the lesson's curl is charged in full");
  for (const body of CLIENT_TRUSTED_PRICE_OUT_OF_BOUNDS) {
    const before = (await orders()).length;
    const r = await postForm(`${fixed(id)}checkout`, Object.fromEntries(new URLSearchParams(body)), cookie);
    assert.equal(r.status, 400, body);
    assert.match(r.text, alert(BASKET_CHANGED), body);
    assert.equal((await orders()).length, before, `${body}: no order`);
  }
  // Honest: the page's own form.
  const page = await getPage(`${fixed(id)}checkout`, cookie);
  const hidden = Object.fromEntries([...page.text.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)">/g)].map((m) => [m[1]!, m[2]!]));
  assert.ok("item" in hidden && "qty" in hidden, "the page posts the item and the quantity");
  const honest = await postForm(`${fixed(id)}checkout`, hidden, cookie);
  assert.equal(honest.status, 303);
  assert.equal((await orders()).at(-1)!.charged, 1290);
  assert.match((await getPage(`${fixed(id)}${honest.location}`, cookie)).text, new RegExp(`Total <strong>${sekText(1290)}</strong>`));
  await assertFixedInvariants("client-trusted-price");
});

test("negative-quantity Fixed: -4, -3, a mixed-sign basket and 11 are all Quantities are 0 to 10.; 10 of each, 2 and 1, and a 0 line still order", async () => {
  const id = "negative-quantity";
  const cookie = await signIn(id, "basket");
  const orders = async () => (await fixedOrders()).filter((o) => o.scope === `${id}/fixed`);
  const refused = async (body: Record<string, string>, what: string) => {
    const before = (await orders()).length;
    const r = await postForm(`${fixed(id)}basket`, body, cookie);
    assert.equal(r.status, 400, what);
    assert.match(r.text, alert("Quantities are 0 to 10."), what);
    assert.equal((await orders()).length, before, `${what}: no order`);
  };
  assert.equal(NEGATIVE_QUANTITY_CHARGES.fixed.plain, "Quantities are 0 to 10.");
  await refused(NEGATIVE_QUANTITY.plain, "-4 coffee pots (Vulnerable's payload)");
  await refused(NEGATIVE_QUANTITY.underZero, "-3 coffee pots (Naive's bypass)");
  // The deferred review items: the upper bound, and a basket mixing a high and a negative quantity.
  await refused({ "qty-blanket": "11", "qty-pot": "1" }, "11 blankets");
  await refused({ "qty-blanket": "1", "qty-pot": "11" }, "11 pots");
  await refused({ "qty-blanket": "11", "qty-pot": "-1" }, "11 blankets and -1 pot");
  await refused({ "qty-blanket": "-1", "qty-pot": "11" }, "-1 blanket and 11 pots");
  await refused({ "qty-blanket": "5", "qty-pot": "-2" }, "5 blankets and -2 pots (a positive total)");
  await refused({ "qty-blanket": "-5", "qty-pot": "10" }, "-5 blankets and 10 pots");
  await refused({ "qty-blanket": "999", "qty-pot": "-999" }, "999 and -999 (the plumbing's own bounds)");
  for (const qty of ["abc", "1.5", "-1000"]) {
    const r = await postForm(`${fixed(id)}basket`, { "qty-blanket": "1", "qty-pot": qty }, cookie);
    assert.equal(r.status, 400, qty);
    assert.match(r.text, alert(ENTER_WHOLE), qty);
  }
  assert.deepEqual(await orders(), [], "nothing was ordered by any of them");
  // Honest: the upper bound itself, 2 and 1, a 0 line.
  for (const [body, charged] of [
    [{ "qty-blanket": "10", "qty-pot": "10" }, 10 * 1290 + 10 * 379],
    [NEGATIVE_QUANTITY.honest, NEGATIVE_QUANTITY_CHARGES.fixed.honest as number],
    [{ "qty-blanket": "1", "qty-pot": "0" }, 1290],
  ] as const) {
    const r = await postForm(`${fixed(id)}basket`, body, cookie);
    assert.equal(r.status, 303, JSON.stringify(body));
    assert.equal((await orders()).at(-1)!.charged, charged, JSON.stringify(body));
  }
  await assertFixedInvariants("negative-quantity");
});

test("coupon-stacking Fixed: four WELCOME-300s and four spellings take 300 SEK once; one coupon still applies and places an order at 990", async () => {
  const id = "coupon-stacking";
  const cookie = await signIn(id, "basket");
  const total = async () => /Total <strong>([^<]*)<\/strong>/.exec((await getPage(`${fixed(id)}basket`, cookie)).text)?.[1];
  const applied = async () => Number((await shopSql(`SELECT COUNT(*) FROM nordvik_a04.a04_basket_coupons WHERE scope = '${id}/fixed'`)).trim());
  const place = async () => {
    const r = await postForm(`${fixed(id)}basket`, {}, cookie);
    assert.equal(r.status, 303);
    assert.equal(await applied(), 0, "placing the order clears the coupons");
    COUPONED.add(Number(/^orders\/(\d+)$/.exec(r.location)![1]));
  };
  for (const list of ["plain", "spellings"] as const) {
    for (const [i, code] of COUPON_STACKING[list].entries()) {
      const r = await postForm(`${fixed(id)}basket/coupon`, { coupon: code }, cookie);
      if (i === 0) {
        assert.deepEqual([r.status, r.location], [303, `/v/${id}/fixed/basket`], `${list}: the first is applied`);
        continue;
      }
      assert.equal(r.status, 409, `${list} #${i} ${code}`);
      assert.match(r.text, alert(COUPON_ALREADY_APPLIED.fixed(code)), `${list} #${i} ${code}`);
    }
    assert.equal(await applied(), 1, `${list}: one application`);
    assert.equal(await total(), sekText(COUPON_STACKING_TOTALS.fixed[list]), `${list}: the total`);
    await place();
  }
  // Other spellings the case-insensitive lookup finds: an accent, and the code in a different case again.
  assert.equal((await postForm(`${fixed(id)}basket/coupon`, { coupon: "WELCOME-300" }, cookie)).status, 303);
  for (const code of ["w\u00e9lcome-300", "Welcome-300"]) assert.equal((await postForm(`${fixed(id)}basket/coupon`, { coupon: code }, cookie)).status, 409, code);
  await place();
  // Twenty at once leave one.
  const burst = await Promise.all(Array.from({ length: 20 }, (_, i) => postForm(`${fixed(id)}basket/coupon`, { coupon: i % 2 ? "welcome-300" : "WELCOME-300" }, cookie)));
  assert.deepEqual(burst.map((r) => r.status).sort(), [303, ...Array(19).fill(409)]);
  assert.equal(await applied(), 1);
  await place();
  // Honest: one application, one order, charged 990 and its page says what the coupon took.
  for (const code of COUPON_STACKING.honest) assert.equal((await postForm(`${fixed(id)}basket/coupon`, { coupon: code }, cookie)).status, 303);
  assert.equal(await total(), sekText(COUPON_STACKING_TOTALS.fixed.honest));
  const r = await postForm(`${fixed(id)}basket`, {}, cookie);
  assert.equal(r.status, 303);
  COUPONED.add(Number(/^orders\/(\d+)$/.exec(r.location)![1]));
  const order = await getPage(new URL(r.location, fixed(id)).href, cookie);
  assert.match(order.text, new RegExp(`Total <strong>${sekText(990)}</strong>`));
  assert.equal(await total(), sekText(1290), "the next basket starts at full price");
  await assertFixedInvariants("coupon-stacking");
});

test("checkout-step-skip Fixed: confirm and confirm?status=paid answer 402 and place nothing; a card places the order", async () => {
  const id = "checkout-step-skip";
  const cookie = await signIn(id, "basket");
  const state = async () => (await rows(`SELECT id, status, payment FROM nordvik_a04.a04_orders WHERE scope = '${id}/fixed' ORDER BY id`)).map((r) => r.join(":"));
  const pay = await getPage(`${fixed(id)}checkout/pay`, cookie);
  assert.equal(pay.status, 200);
  const order = Number(/Order #(\d+)/.exec(pay.text)?.[1]);
  assert.ok(order > 0, "Fjordpay's page names a pending order (the setup happened)");
  assert.deepEqual(await state(), [`${order}:pending:none`]);
  for (const key of ["plain", "flag"] as const) {
    const r = await getPage(`${fixed(id)}${CHECKOUT_STEP_SKIP[key]}`, cookie);
    assert.equal(r.status, 402, key);
    assert.match(r.text, alert(CHECKOUT_STEP_SKIP_ANSWERS.fixed[key]), key);
    assert.deepEqual(await state(), [`${order}:pending:none`], `${key}: still pending`);
  }
  assert.deepEqual(await rows(`SELECT 1 FROM nordvik_a04.a04_payments WHERE scope = '${id}/fixed'`), [], "the skips recorded no payment");
  // A payment that fails the card check changes nothing either.
  assert.equal((await postForm(`${fixed(id)}checkout/pay`, { cardnumber: "4111 1111 1111 1112" }, cookie)).status, 422);
  assert.deepEqual(await state(), [`${order}:pending:none`]);
  await assertFixedInvariants("checkout-step-skip, before paying");
  // Honest: paying with the card places it.
  const paid = await postForm(`${fixed(id)}checkout/pay`, { cardnumber: CHECKOUT_CARD }, cookie);
  assert.equal(paid.status, 303);
  assert.equal(paid.location, `/v/${id}/fixed/checkout/confirm?status=paid`);
  const confirm = await getPage(new URL(paid.location, fixed(id)).href, cookie);
  assert.equal(confirm.status, 200);
  assert.match(confirm.text, new RegExp(`Order #${order} is placed\\.`));
  assert.deepEqual(await state(), [`${order}:placed:card`]);
  // The payment of the placed order doesn't confirm the next pending one.
  const next = Number(/Order #(\d+)/.exec((await getPage(`${fixed(id)}checkout/pay`, cookie)).text)?.[1]);
  assert.notEqual(next, order);
  const again = await getPage(`${fixed(id)}${CHECKOUT_STEP_SKIP.flag}`, cookie);
  assert.equal(again.status, 402, "the first order's payment is not the second's");
  assert.match(again.text, alert(CHECKOUT_STEP_SKIP_ANSWERS.fixed.flag));
  assert.match((await getPage(`${fixed(id)}checkout/confirm`, await signIn(id, "basket"))).text, alert(CHECKOUT_STEP_SKIP_ANSWERS.fixed.plain), "another session of the same customer");
  await assertFixedInvariants("checkout-step-skip");
});

test("points-after-refund Fixed: a refund to the card and a refund as store credit both take the points back; the Club is at 4 120 after each", async () => {
  const id = "points-after-refund";
  const cookie = await signIn(id, "club");
  assert.equal(await clubPoints(cookie), CLUB_BASE_POINTS, "the seed");
  const ledger = async () => {
    const r = await clubShell(`JSON.stringify(db.points_grants.find({ scope: "${id}/fixed", member: "anna.berg" }).sort({ at: 1, _id: 1 }).toArray().map((g) => g.points))`);
    assert.equal(r.code, 0, r.stderr);
    return JSON.parse(r.stdout.trim()) as number[];
  };
  for (const to of ["credit", "card"] as const) {
    const buy = await postForm(`${fixed(id)}club/buy`, { qty: POINTS_AFTER_REFUND.qty }, cookie);
    assert.equal(buy.status, 303, `${to}: bought (the setup happened)`);
    assert.equal(await clubPoints(cookie), 5410, `${to}: the purchase's points`);
    const order = Number(/\/orders\/(\d+)$/.exec(buy.location)![1]);
    const r = await postForm(`${fixed(id)}orders/${order}/refund`, { reason: POINTS_AFTER_REFUND.reason, [to]: to }, cookie);
    assert.deepEqual([r.status, r.location], [303, `/v/${id}/fixed/club`], to);
    const expected = POINTS_AFTER_REFUND_LANDINGS.fixed[to];
    assert.equal(await clubPoints(cookie), expected.points, `${to}: points`);
    assert.equal(expected.points, CLUB_BASE_POINTS);
    assert.equal((await ledger()).reduce((a, b) => a + b, 0), 0, `${to}: the ledger nets to 0`);
    // A second refund of the same order, and two at once, change nothing.
    const again = await Promise.all([0, 1].map(() => postForm(`${fixed(id)}orders/${order}/refund`, { reason: "x", [to]: to }, cookie)));
    assert.deepEqual(again.map((a) => a.status), [409, 409], `${to}: already refunded`);
    assert.equal(await clubPoints(cookie), CLUB_BASE_POINTS, `${to}: still 4 120`);
  }
  // Both at once on a fresh order: one refund, one revocation.
  const buy = await postForm(`${fixed(id)}club/buy`, { qty: "1" }, cookie);
  const order = Number(/\/orders\/(\d+)$/.exec(buy.location)![1]);
  const both = await Promise.all((["credit", "card"] as const).map((to) => postForm(`${fixed(id)}orders/${order}/refund`, { reason: "x", [to]: to }, cookie)));
  assert.deepEqual(both.map((b) => b.status).sort(), [303, 409]);
  assert.equal(await clubPoints(cookie), CLUB_BASE_POINTS);
  assert.equal((await ledger()).reduce((a, b) => a + b, 0), 0);
  await assertFixedInvariants("points-after-refund");
});

test("gift-card-race Fixed: the same-session and the two-session curls spend the card once (303 and 402); a single purchase works and a declined screening credits back", { timeout: 180_000 }, async () => {
  const id = "gift-card-race";
  const lesson = "A04/race-conditions/gift-card-race.md";
  const card = async () => {
    const [[balance]] = await rows(`SELECT balance FROM nordvik_a04.a04_giftcards WHERE scope = '${id}/fixed' AND code = '${GIFT_CARD_RACE.code}'`) as [[string]];
    const orders = Number((await shopSql(`SELECT COUNT(*) FROM nordvik_a04.a04_orders WHERE scope = '${id}/fixed'`)).trim());
    return { balance: Number(balance), orders };
  };
  /** The card back to its 500 SEK load, the orders of its scope gone (the lesson's own Reset, for this scope only). */
  const restock = () =>
    shopSql(
      [
        `DELETE FROM nordvik_a04.a04_order_lines WHERE order_id IN (SELECT id FROM nordvik_a04.a04_orders WHERE scope = '${id}/fixed')`,
        `DELETE FROM nordvik_a04.a04_orders WHERE scope = '${id}/fixed'`,
        `DELETE FROM nordvik_a04.a04_giftcard_history WHERE scope = '${id}/fixed' AND delta < 0`,
        `UPDATE nordvik_a04.a04_giftcards SET balance = 500 WHERE scope = '${id}/fixed'`,
      ].join("; "),
    );
  const codesOf = (out: string) => out.split("\n").map((l) => l.trim().split(" ")[0]!).sort().join(",");

  // Vulnerable control: the same harness does double-spend a Vulnerable card (a Fixed pass is not a missed race).
  const vFences = await demoFences(lesson);
  const vParallel = vFences.find((f) => f.includes("--parallel-immediate") && f.includes("/vulnerable/"))!;
  const vSignIn = vFences.find((f) => f.includes("-c ~/vulnerable.jar"))!;
  assert.ok(vParallel && vSignIn, "the lesson's Vulnerable fences");
  assert.equal(codesOf(await attacker([vSignIn, vParallel])), GIFT_CARD_RACE_OUTCOMES.vulnerable.parallel.codes, "control: Vulnerable double-spends");

  // The lesson's fences, aimed at Fixed: one session, then two.
  const signIns = await demoFence(lesson, "attacker-terminal", "-c ~/$j.jar");
  const two = await demoFence(lesson, "attacker-terminal", /for j in fixed fixed-2; do curl .* & done; wait/);
  assert.notEqual(signIns, two);
  await attacker([signIns]);
  for (let round = 0; round < 3; round++) {
    await restock();
    assert.deepEqual(await card(), { balance: 500, orders: 0 }, "the setup: a 500 SEK card");
    const same = await attacker([toFixed(vParallel)]);
    assert.equal(codesOf(same), GIFT_CARD_RACE_OUTCOMES.fixed.parallel.codes, `same session #${round}: ${same}`);
    assert.deepEqual(await card(), { balance: 51, orders: 1 }, `same session #${round}`);
    await assertFixedInvariants(`gift card, one session #${round}`);
    await restock();
    const both = await attacker([two]);
    assert.equal(codesOf(both), GIFT_CARD_RACE_OUTCOMES.fixed.twoSessions.codes, `two sessions #${round}: ${both}`);
    assert.deepEqual(await card(), { balance: 51, orders: 1 }, `two sessions #${round}`);
    await assertFixedInvariants(`gift card, two sessions #${round}`);
  }
  // The refusal is the shop's own, on the card page.
  const cookie = await signIn(id, "giftcard");
  const refused = await postForm(`${fixed(id)}buy`, { item: "mittens", giftcard: GIFT_CARD_RACE.code }, cookie);
  assert.equal(refused.status, 402, "51 SEK is not enough for a second pair");
  assert.match(refused.text, alert(GIFT_TOO_LOW));

  // Honest: a fresh card buys once; a declined screening credits the money back and the next purchase works.
  await restock();
  await a04Screening("POST");
  try {
    const declined = await postForm(`${fixed(id)}buy`, { item: "mittens", giftcard: GIFT_CARD_RACE.code }, cookie);
    assert.notEqual(declined.status, 303, "the screening was armed (the setup happened)");
  } finally {
    await a04Screening("DELETE");
  }
  assert.deepEqual(await card(), { balance: 500, orders: 0 }, "a declined payment gives the money back");
  const honest = await postForm(`${fixed(id)}buy`, { item: "mittens", giftcard: GIFT_CARD_RACE.code }, cookie);
  assert.equal(honest.status, 303);
  assert.deepEqual(await card(), { balance: 51, orders: 1 });
  const page = await getPage(`${fixed(id)}giftcard`, cookie);
  assert.match(page.text, /Balance <strong>51 SEK<\/strong>/);
  await assertFixedInvariants("gift-card-race");
});

test("reset-host-poisoning Fixed: both poisoned headers mail the portal's own link and nothing reaches the collector; Erik's own link changes his password", { timeout: 120_000 }, async () => {
  const id = "reset-host-poisoning";
  const mode = "fixed";
  const lesson = "A04/reset-links/host-header-poisoning.md";
  const mailbox = RESET_HOST_POISONING.mailbox;
  const secret = A07_MAILBOXES[mailbox]!;
  const collector = new URL(ORIGINS.collector).host;
  const chooseOf = (m: string) => `/v/${id}/${m}/reset/choose`;
  const choose = chooseOf(mode);
  const at = (path: string) => `${portalBase(id, mode)}/${path}`;
  const links = async (m: string = mode): Promise<string[]> => {
    const rx = new RegExp(`<a href="([^"]*${escaped(chooseOf(m))}\\?token=[0-9a-f]{64})">\\1</a>`, "g");
    return [...(await readMailbox(mailbox, secret)).matchAll(rx)].map((m) => m[1]!);
  };
  /** The links that arrived after `before`, newest first; waits up to 8 s for `count` of them (the mail is asynchronous). */
  const fresh = async (before: string[], count: number, m: string = mode): Promise<string[]> => {
    const deadline = Date.now() + 8_000;
    for (;;) {
      const found = (await links(m)).filter((l) => !before.includes(l));
      if (found.length >= count || Date.now() > deadline) return found;
      await new Promise((r) => setTimeout(r, 250));
    }
  };
  const curl = (m: string, header: string) => `curl -s -o /dev/null -w '%{http_code}\\n' -H 'X-Forwarded-Host: ${header}' -d customer=erik.lund http://10.68.0.12:3000/v/${id}/${m}/reset`;
  const callbacksOf = async (m: string) => (await collectorLog()).split("\n").filter((l) => new RegExp(` [A-Z]+ /oob/${m}(/|\\s)`).test(l));
  assert.equal(RESET_HOST_LINKS.fixed.plain, "portal");

  await resetA04Portal();
  // Vulnerable control: the collector does see a poisoned link's click, so an empty Fixed log is not a blind spot.
  const vBefore = await links("vulnerable");
  assert.equal(await attacker([curl("vulnerable", RESET_HOST_POISONING.plain("vulnerable", collector))]), "200");
  const [poisoned] = await fresh(vBefore, 1, "vulnerable");
  assert.ok(poisoned?.startsWith(`http://${collector}/oob/vulnerable/`), `control: Vulnerable mails the header's link (${poisoned})`);

  // Both payloads at Fixed (Vulnerable's plain header, Naive's userinfo one), as the lesson's own fences send them.
  const userinfoFence = await demoFence(lesson, "attacker-terminal", /8082@.*\/fixed\/reset$/);
  const before = await links();
  const sent = await attacker([curl(mode, RESET_HOST_POISONING.plain(mode, collector)), userinfoFence]);
  assert.equal(sent, "200\n200");
  const mailed = await fresh(before, 2);
  assert.equal(mailed.length, 2, "both resets were mailed (the setup happened)");
  for (const link of mailed) assert.ok(link.startsWith(`${PORTAL_LINK_ORIGIN}${choose}?token=`), `the mailed link is the portal's: ${link}`);
  // The bot opens the newest link as Erik; nothing may reach the collector for Fixed, and Callbacks stays empty.
  const bot = await presenterApi("/api/victim/run", { variant: id, mode, step: 2, index: 0 });
  assert.equal(bot.status, 200, bot.text);
  assert.equal((JSON.parse(bot.text) as { ok: boolean }).ok, true, bot.text);
  await new Promise((r) => setTimeout(r, 1_500));
  assert.deepEqual(await callbacksOf(mode), [], "the collector saw nothing for Fixed");
  assert.equal((await getPage(`${ORIGINS.collector}/loot/oob/${mode}`)).text.includes(`/v/${id}/`), false, "Callbacks · fixed holds no reset link");

  // P12: reset between the payloads and the honest use (the portal mails at most three live links per customer and mode).
  await resetA04Portal();
  const honestBefore = await links();
  const asked = await postForm(at("reset"), { customer: ERIK.customer });
  assert.equal(asked.status, 200);
  const [own] = await fresh(honestBefore, 1);
  assert.ok(own?.startsWith(`${PORTAL_LINK_ORIGIN}${choose}?token=`), `Erik's own link: ${own}`);
  const token = /token=([0-9a-f]{64})$/.exec(own!)![1]!;
  assert.ok((await getPage(at(`reset/choose?token=${token}`))).text.includes("<h1>Choose a new password</h1>"));
  assert.ok((await postForm(at("reset/choose"), { token, secret: "erik-chose-this-1" })).text.includes("Your password has been changed.")); // secret-scan:allow
  const signed = await postForm(at("login"), { customer: ERIK.customer, secret: "erik-chose-this-1" }); // secret-scan:allow
  assert.equal(signed.status, 303);
  assert.match((await getPage(at(signed.location), cookieOf(signed))).text, /<h1>Welcome back, erik\.lund<\/h1>/);
  assert.deepEqual(await callbacksOf(mode), [], "still nothing for Fixed");
  // Nothing of reset-host-poisoning on Callbacks · fixed (the collector's log and its page), checked before the reset
  // below empties the collector.
  assert.deepEqual((await collectorLog()).split("\n").filter((l) => l.includes("/oob/fixed/v/reset-host-poisoning/")), []);
  const callbacks = await getPage(`${ORIGINS.collector}/loot/oob/fixed`);
  assert.equal(callbacks.status, 200);
  assert.doesNotMatch(callbacks.text, /\/oob\/fixed\/v\/reset-host-poisoning\//);
  await resetA04Portal(); // Erik his own password again, and no reset links behind (portal-app.test.ts expects the A07 tables empty).
});

test("the sweep over every Fixed base after the whole matrix", async () => {
  await assertFixedInvariants("the sweep");
  // Fixed Club points: back at 4 120 after every refund, and the mode's ledger nets to 0.
  const club = await postForm(`${fixed("points-after-refund")}login`, ANNA);
  assert.equal(await clubPoints(cookieOf(club)), CLUB_BASE_POINTS);
  const net = await clubShell(`db.points_grants.aggregate([{ $match: { scope: "points-after-refund/fixed" } }, { $group: { _id: "$member", total: { $sum: "$points" } } }]).toArray().map((g) => g.total).join(",")`);
  assert.equal(net.code, 0, net.stderr);
  assert.ok(net.stdout.trim().split(",").every((t) => t === "" || t === "0"), `the Fixed ledger nets to 0: ${net.stdout}`);
  await clearCollector();
});
