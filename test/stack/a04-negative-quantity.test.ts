// A04 negative-quantity: the shop's basket lists the wool blanket (1 290 SEK) and the enamel coffee pot (379 SEK), each
// with a quantity field. Vulnerable takes any whole number, so −4 pots make the order −226 SEK, refunded to Anna's card.
// Naive refuses an order whose total is below 0: −4 answers "The order total can't be negative.", and −3 places an order
// of 153 SEK. Fixed allows each quantity 0 to 10: −3 answers "Quantities are 0 to 10.", while 2 blankets and a pot order
// as before and a 0 drops a line. A quantity that is not a whole number −999..999 is "Enter a whole number." in every
// mode. Order numbers come from one AUTO_INCREMENT: no test expects one (P14).
import { afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { a04Base, closeTraceCursors, demoFences, getPage, postForm, resetA04Shop, restoreShopUsers, shopSql, traceCursor } from "./helpers.ts";
import { ENTER_WHOLE, NEGATIVE_QUANTITY, NEGATIVE_QUANTITY_CHARGES, NEGATIVE_QUANTITY_NOT_WHOLE } from "./a04-payloads.ts";

const ID = "negative-quantity";
const LESSON = "A04/price-integrity/negative-quantity.md";
type Mode = "vulnerable" | "naive" | "fixed";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const base = (mode: Mode) => a04Base(ID, mode);
const ANNA = { customer: "anna.berg", secret: "midsommar-pole-7" }; // secret-scan:allow
const BODIES = ["plain", "underZero", "honest"] as const;
/** An amount as the page writes it: U+202F groups thousands, U+2212 is the minus sign. */
const sekText = (n: number) => `${n < 0 ? "\u2212" : ""}${Math.abs(n).toLocaleString("en-GB").replace(/,/g, "\u202f")} SEK`;
/** A quantity as the page writes it (a real minus sign). */
const qtyText = (n: number) => `${n < 0 ? "−" : ""}${Math.abs(n)}`;
const escaped =(s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "(?:'|&#39;|&#x27;)");

before(restoreShopUsers);
beforeEach(resetA04Shop);
afterEach(closeTraceCursors);

/** Anna's browser session in the mode; the sign-in lands on the basket. */
async function signIn(mode: Mode): Promise<string> {
  const r = await postForm(`${base(mode)}login`, ANNA);
  assert.equal(r.status, 303, `${mode}: sign-in`);
  assert.equal(r.location, "basket", `${mode}: the sign-in lands on the basket`);
  return r.setCookies.map((c) => c.split(";")[0]!).join("; ");
}

/** The mode's orders in the database: each order's charged amount and its lines (slug:qty:unit price), oldest first. */
async function dbOrders(mode: Mode): Promise<Array<{ id: number; charged: number; lines: string }>> {
  const out = (
    await shopSql(
      "SELECT o.id, o.charged, GROUP_CONCAT(CONCAT(l.slug, ':', l.qty, ':', l.unit_price) ORDER BY l.id SEPARATOR ',') " +
        "FROM nordvik_a04.a04_orders o JOIN nordvik_a04.a04_order_lines l ON l.order_id = o.id " +
        `WHERE o.scope = '${ID}/${mode}' AND o.customer = 'anna.berg' AND o.status = 'placed' AND o.payment = 'card' GROUP BY o.id ORDER BY o.id`,
    )
  ).trim();
  return out === "" ? [] : out.split("\n").map((row) => {
    const [id, charged, lines] = row.split("\t");
    return { id: Number(id), charged: Number(charged), lines: lines! };
  });
}

/** Posts the basket with the two quantities; the order's number when it was placed, else the refusal page. */
async function order(mode: Mode, cookie: string, body: Record<string, string>): Promise<{ id?: number; status: number; text: string; location: string }> {
  const r = await postForm(`${base(mode)}basket`, body, cookie);
  const id = /^orders\/(\d+)$/.exec(r.location)?.[1];
  return { id: id === undefined ? undefined : Number(id), status: r.status, text: r.text, location: r.location };
}

const linesText = (blanket: string, pot: string) =>
  [Number(blanket) !== 0 ? `wool-blanket:${Number(blanket)}:1290` : "", Number(pot) !== 0 ? `coffee-pot:${Number(pot)}:379` : ""].filter(Boolean).join(",");

test("the lesson's fences are the brief's: per mode Anna's sign-in, then −4 (V), −4 and −3 (N), −3 (F), all in the Victim pane", async () => {
  const signIn = [ANNA.customer, ANNA.secret];
  assert.deepEqual(await demoFences(LESSON, "victim"), [...signIn, "-4", ...signIn, "-4", "-3", ...signIn, "-3"]);
  for (const other of ["attacker-terminal", "victim-link", "victim-bot", "attacker-web", "victim-mail"]) assert.deepEqual(await demoFences(LESSON, other), [], other);
});

test("the basket needs a sign-in; Anna's lists the blanket and the pot, one of each, 1 669 SEK, in every mode", async () => {
  for (const mode of MODES) {
    const none = await getPage(`${base(mode)}basket`);
    assert.deepEqual([none.status, none.location], [303, `/v/${ID}/${mode}/login`], mode);
    const page = await getPage(`${base(mode)}basket`, await signIn(mode));
    assert.equal(page.status, 200, mode);
    assert.match(page.text, /<h1>Your basket<\/h1>/, mode);
    assert.match(page.text, /Wool blanket, fjord blue[\s\S]*Enamel coffee pot/, mode);
    assert.match(page.text, /<input name="qty-blanket" value="1" type="text" inputmode="numeric"/, mode);
    assert.match(page.text, /<input name="qty-pot" value="1" type="text" inputmode="numeric"/, mode);
    assert.match(page.text, /Total <strong>1\s669 SEK<\/strong>/, mode);
    assert.match(page.text, /<button type="submit">Place order<\/button>/, mode);
    const signedOut = await postForm(`${base(mode)}basket`, NEGATIVE_QUANTITY.plain);
    assert.deepEqual([signedOut.status, signedOut.location], [303, `/v/${ID}/${mode}/login`], `${mode}: a signed-out order`);
  }
  assert.deepEqual(await dbOrders("vulnerable"), []);
});

test("the landing table: each mode's −4, −3 and honest order, in the database, on the order's page and on Orders", async () => {
  for (const mode of MODES) {
    const cookie = await signIn(mode);
    for (const body of BODIES) {
      const fields = NEGATIVE_QUANTITY[body];
      const before = await dbOrders(mode);
      const r = await order(mode, cookie, fields);
      const expected = NEGATIVE_QUANTITY_CHARGES[mode][body];
      if (typeof expected === "string") {
        assert.equal(r.status, 400, `${mode} ${body}: refused`);
        assert.match(r.text, new RegExp(`<p class="alert" role="alert">${escaped(expected)}</p>`), `${mode} ${body}`);
        assert.match(r.text, new RegExp(`name="qty-pot" value="${escaped(fields["qty-pot"])}"`), `${mode} ${body}: the typed value stays`);
        assert.deepEqual(await dbOrders(mode), before, `${mode} ${body}: no order`);
        continue;
      }
      assert.equal(r.status, 303, `${mode} ${body}: placed, got ${r.status} ${r.location}`);
      const rows = await dbOrders(mode);
      assert.deepEqual(rows.at(-1), { id: r.id, charged: expected, lines: linesText(fields["qty-blanket"], fields["qty-pot"]) }, `${mode} ${body}: the database`);
      const page = await getPage(`${base(mode)}orders/${r.id}`, cookie);
      assert.equal(page.status, 200);
      assert.match(page.text, new RegExp(`Total <strong>${sekText(expected)}</strong>`), `${mode} ${body}: the order page`);
      const pot = Number(fields["qty-pot"]);
      assert.match(page.text, new RegExp(`Enamel coffee pot</td><td class="num">${qtyText(pot)}</td><td class="num">379 SEK</td><td class="num">${sekText(pot * 379)}</td>`), `${mode} ${body}: the pot's line`);
      if (expected < 0) assert.match(page.text, new RegExp(`We refund ${sekText(-expected)} to your card\\.`), `${mode} ${body}: the refund`);
      else assert.doesNotMatch(page.text, /We refund/, `${mode} ${body}`);
      const list = await getPage(`${base(mode)}orders`, cookie);
      assert.match(list.text, new RegExp(`>#${r.id}</a></td><td class="cell-clip">Wool blanket, fjord blue × ${fields["qty-blanket"]}, Enamel coffee pot × ${qtyText(pot)}</td>[\\s\\S]*?<td class="num">${sekText(expected)}</td>`), `${mode} ${body}: Orders`);
    }
  }
});

test("vulnerable: the confirmation is the brief's, blanket 1 × 1 290, pot −4 × 379 = −1 516, Total −226, a 226 SEK refund; the trace says so", async () => {
  const cookie = await signIn("vulnerable");
  const trace = await traceCursor(ID, "shop", "vulnerable");
  const r = await order("vulnerable", cookie, NEGATIVE_QUANTITY.plain);
  assert.ok(r.id, r.location);
  const page = await getPage(`${base("vulnerable")}orders/${r.id}`, cookie);
  assert.match(page.text, /Wool blanket, fjord blue<\/td><td class="num">1<\/td><td class="num">1\s290 SEK<\/td><td class="num">1\s290 SEK<\/td>/);
  assert.match(page.text, /Enamel coffee pot<\/td><td class="num">\u22124<\/td><td class="num">379 SEK<\/td><td class="num">\u22121\s516 SEK<\/td>/);
  assert.match(page.text, /Total <strong>\u2212226 SEK<\/strong>/);
  assert.match(page.text, /We refund 226 SEK to your card\./);
  assert.match(page.text, /Paid by card/);
  const note = await trace.next((e) => e["mode"] === "vulnerable" && e["kind"] === "note");
  assert.equal(note["detail"], `basket: posted qty-blanket=1, qty-pot=-4; order #${r.id} charged \u2212226 SEK`);
});

test("fixed: 2 blankets and a pot order 2 580 + 379 = 2 959 SEK; a 0 on the pot drops its line", async () => {
  const cookie = await signIn("fixed");
  const two = await order("fixed", cookie, NEGATIVE_QUANTITY.honest);
  assert.equal(two.status, 303);
  const page = await getPage(`${base("fixed")}orders/${two.id}`, cookie);
  assert.match(page.text, /Wool blanket, fjord blue<\/td><td class="num">2<\/td><td class="num">1\s290 SEK<\/td><td class="num">2\s580 SEK<\/td>/);
  assert.match(page.text, /Total <strong>2\s959 SEK<\/strong>/);
  const zero = await order("fixed", cookie, { "qty-blanket": "1", "qty-pot": "0" });
  assert.equal(zero.status, 303);
  assert.deepEqual((await dbOrders("fixed")).at(-1), { id: zero.id, charged: 1290, lines: "wool-blanket:1:1290" });
  const none = await order("fixed", cookie, { "qty-blanket": "0", "qty-pot": "0" });
  assert.equal(none.status, 400);
  assert.match(none.text, /Choose at least one item\./);
});

test("every mode: abc, 1.5 and −1000 answer Enter a whole number., and nothing is ordered", async () => {
  for (const mode of MODES) {
    const cookie = await signIn(mode);
    for (const qty of NEGATIVE_QUANTITY_NOT_WHOLE) {
      const r = await order(mode, cookie, { "qty-blanket": "1", "qty-pot": qty });
      assert.equal(r.status, 400, `${mode}: ${qty}`);
      assert.match(r.text, new RegExp(`<p class="alert" role="alert">${escaped(ENTER_WHOLE)}</p>`), `${mode}: ${qty}`);
    }
    assert.deepEqual(await dbOrders(mode), [], `${mode}: no orders`);
  }
});

test("per-mode state: a Vulnerable order never shows in Naive or Fixed", async () => {
  const r = await order("vulnerable", await signIn("vulnerable"), NEGATIVE_QUANTITY.plain);
  assert.ok(r.id);
  for (const mode of ["naive", "fixed"] as const) {
    const cookie = await signIn(mode);
    assert.equal((await getPage(`${base(mode)}orders/${r.id}`, cookie)).status, 404, mode);
    assert.match((await getPage(`${base(mode)}orders`, cookie)).text, /No orders yet\./, mode);
  }
});

test("Review Focus 1: Vulnerable lands, Reset, lands again", async () => {
  for (let round = 0; round < 2; round++) {
    if (round === 1) await resetA04Shop();
    const cookie = await signIn("vulnerable");
    assert.deepEqual(await dbOrders("vulnerable"), [], `round ${round}: no orders yet`);
    const r = await order("vulnerable", cookie, NEGATIVE_QUANTITY.plain);
    assert.equal(r.status, 303, `round ${round}`);
    assert.deepEqual(await dbOrders("vulnerable"), [{ id: r.id, charged: -226, lines: "wool-blanket:1:1290,coffee-pot:-4:379" }], `round ${round}`);
  }
});
