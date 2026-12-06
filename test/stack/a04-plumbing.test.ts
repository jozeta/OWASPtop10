// A04's plumbing on the running stack (Task 2): the `nordvik_a04` schema with R2's tables, seeds and grant; the
// shared lesson storefront's Orders and order pages, scoped per mode and per customer (another customer's order, or
// another mode's, is the shop's 404); resetA04Shop putting the seeds back; the screening hook answering loopback only;
// and shopJarSignIn's session in the attacker box. The storefront is read at client-trusted-price, whose sign-in
// lands on its checkout. Order numbers come from one AUTO_INCREMENT, so no test expects a fixed one (P14).
import { afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { A04_SHOP_SEED, ORIGINS, a04Base, a04Screening, clubShell, getPage, inAttacker, postForm, resetA04Shop, restoreShopUsers, shopJarSignIn, shopSql } from "./helpers.ts";

const ID = "client-trusted-price";
type Mode = "vulnerable" | "naive" | "fixed";
const ANNA = { customer: "anna.berg", secret: "midsommar-pole-7" }; // secret-scan:allow

before(restoreShopUsers);
beforeEach(resetA04Shop);
afterEach(async () => {
  await clubShell("db.points_grants.deleteMany({ scope: 'key-in-bundle/a04-plumbing' })");
});

async function signIn(mode: Mode): Promise<string> {
  const r = await postForm(`${a04Base(ID, mode)}login`, ANNA);
  assert.equal(r.status, 303, `${mode}: sign-in`);
  assert.equal(r.location, "checkout", "the lesson's landing: its checkout");
  return r.setCookies.map((c) => c.split(";")[0]!).join("; ");
}

/** Inserts an order with one line straight into the schema and returns its number. */
async function insertOrder(scope: string, customer: string, name: string, qty: number, price: number): Promise<number> {
  const out = await shopSql(
    `INSERT INTO nordvik_a04.a04_orders (scope, customer, charged, status, payment) VALUES ('${scope}', '${customer}', ${qty * price}, 'placed', 'card'); ` +
      `SET @o = LAST_INSERT_ID(); INSERT INTO nordvik_a04.a04_order_lines (order_id, slug, name, qty, unit_price) VALUES (@o, 'wool-blanket', '${name}', ${qty}, ${price}); SELECT @o;`,
  );
  const id = Number(out.trim());
  assert.ok(Number.isSafeInteger(id) && id >= 5001, `an order number from 5001 up: ${out}`);
  return id;
}

const count = async (table: string, where = "TRUE") => Number((await shopSql(`SELECT COUNT(*) FROM nordvik_a04.${table} WHERE ${where}`)).trim());

test("nordvik_a04 has R2's tables, the seeds and the shop's grant; the coupon lookup ignores case", async () => {
  const tables = (await shopSql("SELECT table_name FROM information_schema.tables WHERE table_schema = 'nordvik_a04' ORDER BY table_name")).trim().split("\n");
  assert.deepEqual(tables, ["a04_basket_coupons", "a04_coupons", "a04_giftcard_history", "a04_giftcards", "a04_order_lines", "a04_orders", "a04_payments", "a04_store_credit"]);
  assert.match(await shopSql("SHOW GRANTS FOR 'shop'@'%'"), /GRANT SELECT, INSERT, UPDATE, DELETE ON `nordvik_a04`\.\* TO `shop`@`%`/);
  assert.equal((await shopSql("SELECT id, amount FROM nordvik_a04.a04_coupons WHERE code = 'wELCOME-300'")).trim(), "1\t300");
  const cards = (await shopSql("SELECT scope, code, customer, balance FROM nordvik_a04.a04_giftcards ORDER BY scope")).trim();
  assert.equal(cards, [["fixed", 500], ["naive", 949], ["vulnerable", 500]].map(([m, n]) => `gift-card-race/${m}\tGC-2611-7305\tanna.berg\t${n}`).join("\n"));
  assert.equal(await count("a04_giftcard_history", "delta = 500 AND order_id IS NULL AND scope <> 'gift-card-race/naive'"), 2);
  assert.equal(await count("a04_giftcard_history", "delta = 949 AND order_id IS NULL AND scope = 'gift-card-race/naive'"), 1);
  // Not in the A03 lessons' listing: database() is nordvik.
  assert.equal((await shopSql("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'nordvik' AND table_name LIKE 'a04%'")).trim(), "0");
});

test("an order placed in one mode shows on that mode's Orders only", async () => {
  const id = await insertOrder(`${ID}/vulnerable`, "anna.berg", "Wool blanket, fjord blue", 1, 1);
  const vulnerable = await getPage(`${a04Base(ID, "vulnerable")}orders`, await signIn("vulnerable"));
  assert.equal(vulnerable.status, 200);
  assert.match(vulnerable.text, new RegExp(`>#${id}</a>`));
  assert.match(vulnerable.text, /Wool blanket, fjord blue × 1/);
  assert.match(vulnerable.text, /<td class="num">1 SEK<\/td>/);
  assert.match(vulnerable.text, /Paid by card/);
  for (const mode of ["naive", "fixed"] as const) {
    const other = await getPage(`${a04Base(ID, mode)}orders`, await signIn(mode));
    assert.equal(other.status, 200, mode);
    assert.match(other.text, /No orders yet\./, mode);
    assert.doesNotMatch(other.text, new RegExp(`#${id}`), mode);
  }
});

test("orders/<id>: the customer's own order in this mode; another customer's, or another mode's, is the shop's 404", async () => {
  const own = await insertOrder(`${ID}/vulnerable`, "anna.berg", "Wool blanket, fjord blue", 2, 1290);
  const eriks = await insertOrder(`${ID}/vulnerable`, "erik.lund", "Enamel coffee pot", 1, 379);
  const naives = await insertOrder(`${ID}/naive`, "anna.berg", "Knitted mittens, grey", 1, 449);
  const cookie = await signIn("vulnerable");
  const page = await getPage(`${a04Base(ID, "vulnerable")}orders/${own}`, cookie);
  assert.equal(page.status, 200);
  assert.match(page.text, new RegExp(`<h1>Order #${own}</h1>`));
  assert.match(page.text, /Total <strong>2\s580 SEK<\/strong>/);
  for (const [what, id] of [["Erik's", eriks], ["the naive mode's", naives], ["no", 99_999_999], ["not a number", "5001x"]] as const) {
    const r = await getPage(`${a04Base(ID, "vulnerable")}orders/${id}`, cookie);
    assert.equal(r.status, 404, `${what} order`);
    assert.equal(r.text, "Not found", `${what} order: the shop's plain 404`);
  }
  const signedOut = await getPage(`${a04Base(ID, "vulnerable")}orders/${own}`);
  assert.equal(signedOut.status, 303);
  assert.equal(signedOut.location, `/v/${ID}/vulnerable/login`);
});

test("resetA04Shop: each gift card back to its seed (500; Naive 949) with its one history line, every lesson row gone, only points-after-refund's grants deleted", async () => {
  await shopSql(
    "UPDATE nordvik_a04.a04_giftcards SET balance = 51; " +
      "INSERT INTO nordvik_a04.a04_giftcard_history (scope, code, delta, order_id) VALUES ('gift-card-race/vulnerable', 'GC-2611-7305', -449, 5001); " +
      "INSERT INTO nordvik_a04.a04_basket_coupons (scope, customer, coupon_id, apply_key) VALUES ('coupon-stacking/vulnerable', 'anna.berg', 1, 'k'); " +
      "INSERT INTO nordvik_a04.a04_store_credit (scope, customer, amount) VALUES ('points-after-refund/naive', 'anna.berg', 1290); " +
      "INSERT INTO nordvik_a04.a04_payments (scope, order_id, amount, status) VALUES ('checkout-step-skip/fixed', 5001, 1290, 'captured'); " +
      "UPDATE nordvik_a04.a04_coupons SET amount = 3000",
  );
  await insertOrder(`${ID}/fixed`, "anna.berg", "Wool blanket, fjord blue", 1, 1290);
  const grant = (scope: string) => `db.points_grants.insertOne({ scope: '${scope}', member: 'anna.berg', points: 1290, reason: 'a04 plumbing', at: new Date() }).acknowledged`;
  for (const scope of ["points-after-refund/vulnerable", "key-in-bundle/a04-plumbing"]) assert.equal((await clubShell(grant(scope))).stdout.trim(), "true");

  await resetA04Shop();

  const balances = (await shopSql("SELECT CONCAT(scope, ':', balance) FROM nordvik_a04.a04_giftcards ORDER BY scope")).trim().split("\n");
  assert.deepEqual(balances, Object.entries(A04_SHOP_SEED.giftcard.balances).map(([s, n]) => `${s}:${n}`).sort());
  assert.equal(await count("a04_giftcards"), 3);
  assert.equal(await count("a04_giftcard_history"), 3);
  const loads = (await shopSql("SELECT CONCAT(scope, ':', delta) FROM nordvik_a04.a04_giftcard_history WHERE order_id IS NULL ORDER BY scope")).trim().split("\n");
  assert.deepEqual(loads, balances, "one load line per card, of its seed balance");
  for (const table of ["a04_orders", "a04_order_lines", "a04_basket_coupons", "a04_store_credit", "a04_payments"]) assert.equal(await count(table), 0, table);
  assert.equal((await shopSql("SELECT id, code, amount FROM nordvik_a04.a04_coupons")).trim(), "1\tWELCOME-300\t300");
  const left = (await clubShell("db.points_grants.distinct('scope', { reason: 'a04 plumbing' }).join(',')")).stdout.trim();
  assert.equal(left, "key-in-bundle/a04-plumbing", "only points-after-refund's grants go");
});

test("the screening hook answers 404 through the gateway and from the attacker box (the shop's own check), ok on loopback", async () => {
  for (const method of ["POST", "DELETE"]) {
    const r = await fetch(`${ORIGINS.shop}/__test/a04/screening-fails`, { method, redirect: "manual", signal: AbortSignal.timeout(10_000) });
    assert.equal(r.status, 404, method);
    assert.equal(await r.text(), "Not found", method);
    // Straight to the shop on nordvik, no gateway in between: the 404 is the shop's loopback check.
    const direct = await inAttacker([`curl -s -X ${method} -w ' %{http_code}' http://10.68.0.11:3000/__test/a04/screening-fails`], 10_000);
    assert.equal(direct.code, 0, direct.stderr);
    assert.equal(direct.stdout.trim(), "Not found 404", `${method} from 10.68.0.20`);
  }
  try {
    await a04Screening("POST");
  } finally {
    await a04Screening("DELETE");
  }
});

test("shopJarSignIn keeps Anna's session in the mode's jar; the jar reads her Orders from the attacker box", async () => {
  await shopJarSignIn(ID, "naive");
  const r = await inAttacker([`curl -s -b ~/naive.jar http://10.68.0.11:3000/v/${ID}/naive/orders`], 10_000);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /<h1>Your orders<\/h1>/);
  assert.match(r.stdout, /No orders yet\./);
  await assert.rejects(shopJarSignIn("reset-host-poisoning", "naive"), /not an A04 shop lesson/);
  await assert.rejects(shopJarSignIn(ID, "naive", "/tmp/x.jar"), /not a jar in the home directory/);
});
