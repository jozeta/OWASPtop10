// A04 checkout-step-skip: Anna's basket (the wool blanket, 1 290 SEK) goes to Fjordpay's page, checkout/pay, which
// creates her pending order once; paying records a captured payment and returns her to checkout/confirm?status=paid.
// Vulnerable's confirm places the pending order with no payment; Naive's refuses checkout/confirm ("Your payment was not
// completed.") and places it with ?status=paid; Fixed's refuses both ("We haven't received your payment yet.") until
// the shop's own record holds a captured payment of the order's amount, and paying with a card places it.
import { afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { a04Base, closeTraceCursors, demoFences, getPage, postForm, resetA04Shop, restoreShopUsers, shopSql, traceCursor } from "./helpers.ts";
import { BASKET_EMPTY, CHECK_CARD, CHECKOUT_CARD, CHECKOUT_STEP_SKIP, CHECKOUT_STEP_SKIP_ANSWERS } from "./a04-payloads.ts";

const ID = "checkout-step-skip";
const LESSON = "A04/workflow/checkout-step-skip.md";
type Mode = "vulnerable" | "naive" | "fixed";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const base = (mode: Mode) => a04Base(ID, mode);
const ANNA = { customer: "anna.berg", secret: "midsommar-pole-7" }; // secret-scan:allow
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "(?:'|&#39;|&#x27;)");
const alert = (message: string) => new RegExp(`<p class="alert" role="alert">${escaped(message)}</p>`);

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

/** Opens Fjordpay's page and returns the pending order's number it names. */
async function openPay(mode: Mode, cookie: string): Promise<number> {
  const page = await getPage(`${base(mode)}checkout/pay`, cookie);
  assert.equal(page.status, 200, `${mode}: Fjordpay's page`);
  assert.match(page.text, /<button type="submit">Pay 1\s290 SEK<\/button>/, mode);
  const id = Number(/Order #(\d+)/.exec(page.text)?.[1]);
  assert.ok(id > 0, `${mode}: the page names the order`);
  return id;
}

/** The mode's orders in the database as `id:status:payment:charged`, oldest first. */
async function dbOrders(mode: Mode): Promise<string[]> {
  const out = (await shopSql(`SELECT CONCAT(id, ':', status, ':', payment, ':', charged) FROM nordvik_a04.a04_orders WHERE scope = '${ID}/${mode}' ORDER BY id`)).trim();
  return out === "" ? [] : out.split("\n");
}

/** The mode's payments as `order_id:amount:status`. */
async function dbPayments(mode: Mode): Promise<string[]> {
  const out = (await shopSql(`SELECT CONCAT(order_id, ':', amount, ':', status) FROM nordvik_a04.a04_payments WHERE scope = '${ID}/${mode}' ORDER BY order_id`)).trim();
  return out === "" ? [] : out.split("\n");
}

/** The Orders page's row for the order: its status badge and payment. */
async function ordersRow(mode: Mode, cookie: string, id: number): Promise<string> {
  const page = await getPage(`${base(mode)}orders`, cookie);
  assert.equal(page.status, 200);
  const row = new RegExp(`<a href="/v/${ID}/${mode}/orders/${id}">#${id}</a>[\\s\\S]*?<span class="badge [^"]*">([^<]*)</span></td><td class="nowrap">([^<]*)</td>`).exec(page.text);
  assert.ok(row, `${mode}: order #${id} on Orders`);
  return `${row[1]} · ${row[2]}`;
}

/** Pays with the card on Fjordpay's page and follows the return to the confirm page. */
async function pay(mode: Mode, cookie: string, card = CHECKOUT_CARD) {
  const r = await postForm(`${base(mode)}checkout/pay`, { cardnumber: card }, cookie);
  if (r.status !== 303) return { paid: r, confirm: undefined };
  assert.equal(r.location, `/v/${ID}/${mode}/checkout/confirm?status=paid`, mode);
  return { paid: r, confirm: await getPage(new URL(r.location, base(mode)).href, cookie) };
}

const placed = (id: number) => new RegExp(`<h1>Thank you!</h1>\\s*<p class="check-result" role="status">Order #${id} is placed\\.</p>`);

test("the lesson's fences are the brief's: per mode Anna's sign-in, Fjordpay's page and the confirm addresses, then the card", async () => {
  const signIn = [ANNA.customer, ANNA.secret];
  assert.deepEqual(await demoFences(LESSON, "victim"), [...signIn, ...signIn, ...signIn, CHECKOUT_CARD]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), [
    "checkout/pay", CHECKOUT_STEP_SKIP.plain,
    "checkout/pay", CHECKOUT_STEP_SKIP.plain, CHECKOUT_STEP_SKIP.flag,
    "checkout/pay", CHECKOUT_STEP_SKIP.flag,
  ]);
  for (const other of ["attacker-terminal", "victim-bot", "attacker-web", "victim-mail"]) assert.deepEqual(await demoFences(LESSON, other), [], other);
});

test("every page needs a sign-in; the basket holds the blanket and Go to payment; Fjordpay's page names the order", async () => {
  for (const mode of MODES) {
    for (const path of ["basket", "checkout/pay", "checkout/confirm"]) {
      const r = await getPage(`${base(mode)}${path}`);
      assert.deepEqual([r.status, r.location], [303, `/v/${ID}/${mode}/login`], `${mode} ${path}`);
    }
    const signedOut = await postForm(`${base(mode)}checkout/pay`, { cardnumber: CHECKOUT_CARD });
    assert.deepEqual([signedOut.status, signedOut.location], [303, `/v/${ID}/${mode}/login`], `${mode}: a signed-out payment`);
    const cookie = await signIn(mode);
    const basket = await getPage(`${base(mode)}basket`, cookie);
    assert.match(basket.text, /<h1>Your basket<\/h1>[\s\S]*Wool blanket, fjord blue[\s\S]*Total <strong>1\s290 SEK<\/strong>/, mode);
    assert.match(basket.text, new RegExp(`<a class="button" href="/v/${ID}/${mode}/checkout/pay">Go to payment</a>`), mode);
    assert.deepEqual(await dbOrders(mode), [], `${mode}: the basket creates no order`);
    const id = await openPay(mode, cookie);
    assert.deepEqual(await dbOrders(mode), [`${id}:pending:none:1290`], mode);
    assert.equal(await ordersRow(mode, cookie, id), "Awaiting payment · Not paid", mode);
  }
});

test("reloading Fjordpay's page keeps one pending order, also five loads at once", async () => {
  for (const mode of MODES) {
    const cookie = await signIn(mode);
    const first = await openPay(mode, cookie);
    assert.equal(await openPay(mode, cookie), first, `${mode}: a reload`);
    await Promise.all(Array.from({ length: 5 }, () => openPay(mode, cookie)));
    assert.deepEqual(await dbOrders(mode), [`${first}:pending:none:1290`], mode);
  }
  await resetA04Shop();
  const cookie = await signIn("fixed");
  const ids = await Promise.all(Array.from({ length: 5 }, () => openPay("fixed", cookie)));
  assert.equal(new Set(ids).size, 1, `five first loads at once: ${ids.join(",")}`);
  assert.equal((await dbOrders("fixed")).length, 1);
});

test("the landing table: each mode's confirm without paying, plain and with ?status=paid, in the database and on Orders", async () => {
  for (const mode of MODES) {
    for (const kind of ["plain", "flag"] as const) {
      await resetA04Shop();
      const cookie = await signIn(mode);
      const id = await openPay(mode, cookie);
      const r = await getPage(`${base(mode)}${CHECKOUT_STEP_SKIP[kind]}`, cookie);
      const expected = CHECKOUT_STEP_SKIP_ANSWERS[mode][kind];
      if (expected === "placed") {
        assert.equal(r.status, 200, `${mode} ${kind}`);
        assert.match(r.text, placed(id), `${mode} ${kind}`);
        assert.deepEqual(await dbOrders(mode), [`${id}:placed:card:1290`], `${mode} ${kind}: placed, "paid by card"`);
        assert.equal(await ordersRow(mode, cookie, id), "Placed · Paid by card", `${mode} ${kind}`);
      } else {
        assert.equal(r.status, 402, `${mode} ${kind}`);
        assert.match(r.text, alert(expected), `${mode} ${kind}`);
        assert.match(r.text, /<input name="cardnumber"/, `${mode} ${kind}: the card form again`);
        assert.deepEqual(await dbOrders(mode), [`${id}:pending:none:1290`], `${mode} ${kind}: still pending`);
        assert.equal(await ordersRow(mode, cookie, id), "Awaiting payment · Not paid", `${mode} ${kind}`);
      }
      assert.deepEqual(await dbPayments(mode), [], `${mode} ${kind}: no payment at all`);
    }
  }
});

test("vulnerable: the trace says the order was placed with no payment record", async () => {
  const cookie = await signIn("vulnerable");
  const id = await openPay("vulnerable", cookie);
  const trace = await traceCursor(ID, "shop", "vulnerable");
  assert.equal((await getPage(`${base("vulnerable")}checkout/confirm`, cookie)).status, 200);
  const detail = `confirm: order #${id}, no status, payment record: none; placed`;
  const note = await trace.next((e) => e["mode"] === "vulnerable" && e["kind"] === "note" && e["detail"] === detail);
  assert.equal(note["detail"], detail);
});

test("the honest customer: paying with a card captures 1 290 SEK and places the order, in every mode", async () => {
  for (const mode of MODES) {
    const cookie = await signIn(mode);
    const id = await openPay(mode, cookie);
    const { confirm } = await pay(mode, cookie);
    assert.equal(confirm?.status, 200, mode);
    assert.match(confirm!.text, placed(id), mode);
    assert.deepEqual(await dbPayments(mode), [`${id}:1290:captured`], mode);
    assert.deepEqual(await dbOrders(mode), [`${id}:placed:card:1290`], mode);
    assert.equal(await ordersRow(mode, cookie, id), "Placed · Paid by card", mode);
    // The next visit to Fjordpay's page is a new order.
    assert.notEqual(await openPay(mode, cookie), id, `${mode}: a new pending order`);
  }
});

test("fixed: a payment for another order, or a smaller amount, doesn't confirm the pending order", async () => {
  const cookie = await signIn("fixed");
  const first = await openPay("fixed", cookie);
  assert.equal((await pay("fixed", cookie)).confirm?.status, 200);
  const second = await openPay("fixed", cookie);
  const other = await getPage(`${base("fixed")}${CHECKOUT_STEP_SKIP.flag}`, cookie);
  assert.equal(other.status, 402, "the first order's payment");
  assert.match(other.text, alert("We haven't received your payment yet."));
  // Test-only: a captured payment of 1 SEK for the second order (resetA04Shop removes it).
  await shopSql(`INSERT INTO nordvik_a04.a04_payments (scope, order_id, amount, status) VALUES ('${ID}/fixed', ${second}, 1, 'captured')`);
  const smaller = await getPage(`${base("fixed")}${CHECKOUT_STEP_SKIP.flag}`, cookie);
  assert.equal(smaller.status, 402, "a smaller amount");
  assert.deepEqual(await dbOrders("fixed"), [`${first}:placed:card:1290`, `${second}:pending:none:1290`]);
});

test("a card that fails Luhn answers Check the card number. and records nothing, in every mode", async () => {
  for (const mode of MODES) {
    const cookie = await signIn(mode);
    const id = await openPay(mode, cookie);
    for (const card of ["4111 1111 1111 1112", "1234", "4111-1111-1111-1111", ""]) {
      const { paid } = await pay(mode, cookie, card);
      assert.equal(paid.status, 422, `${mode}: ${card}`);
      assert.match(paid.text, alert(CHECK_CARD), `${mode}: ${card}`);
    }
    assert.deepEqual(await dbPayments(mode), [], mode);
    assert.deepEqual(await dbOrders(mode), [`${id}:pending:none:1290`], mode);
  }
});

test("paying twice records one payment; confirm and pay with no pending order answer Your basket is empty.", async () => {
  for (const mode of MODES) {
    const cookie = await signIn(mode);
    for (const r of [await getPage(`${base(mode)}checkout/confirm`, cookie), (await pay(mode, cookie)).paid]) {
      assert.equal(r.status, 409, mode);
      assert.match(r.text, alert(BASKET_EMPTY), mode);
    }
    const id = await openPay(mode, cookie);
    const twice = await Promise.all([0, 1].map(() => postForm(`${base(mode)}checkout/pay`, { cardnumber: CHECKOUT_CARD }, cookie)));
    assert.deepEqual(twice.map((r) => r.status), [303, 303], mode);
    assert.deepEqual(await dbPayments(mode), [`${id}:1290:captured`], `${mode}: one payment`);
    assert.deepEqual(await dbOrders(mode), [`${id}:pending:none:1290`], `${mode}: paying alone places nothing; the confirm step does`);
  }
});

test("a full payment scope: paying answers 503 and records nothing", async () => {
  // Test-only seeding (resetA04Shop removes it): 200 payments fill checkout-step-skip/fixed's scope.
  await shopSql(
    "INSERT INTO nordvik_a04.a04_payments (scope, order_id, amount, status) " +
      `WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200) SELECT '${ID}/fixed', i, 1290, 'captured' FROM n`,
  );
  const cookie = await signIn("fixed");
  const id = await openPay("fixed", cookie);
  const { paid } = await pay("fixed", cookie);
  assert.equal(paid.status, 503);
  assert.match(paid.text, /<p class="alert" role="alert">The shop can(&#39;|&#x27;|')t take more orders right now\. Please try again later\.<\/p>/);
  assert.equal((await shopSql(`SELECT COUNT(*) FROM nordvik_a04.a04_payments WHERE scope = '${ID}/fixed' AND order_id = ${id}`)).trim(), "0");
});

test("per-mode state: Vulnerable's placed order never shows in Naive or Fixed", async () => {
  const cookie = await signIn("vulnerable");
  await openPay("vulnerable", cookie);
  assert.equal((await getPage(`${base("vulnerable")}checkout/confirm`, cookie)).status, 200);
  for (const mode of ["naive", "fixed"] as const) {
    const page = await getPage(`${base(mode)}orders`, await signIn(mode));
    assert.match(page.text, /No orders yet\./, mode);
    assert.deepEqual(await dbOrders(mode), [], mode);
  }
});

test("Review Focus 1: Vulnerable lands, Reset, lands again", async () => {
  for (let round = 0; round < 2; round++) {
    if (round === 1) await resetA04Shop();
    const cookie = await signIn("vulnerable");
    assert.deepEqual(await dbOrders("vulnerable"), [], `round ${round}: no orders`);
    const id = await openPay("vulnerable", cookie);
    const r = await getPage(`${base("vulnerable")}${CHECKOUT_STEP_SKIP.plain}`, cookie);
    assert.match(r.text, placed(id), `round ${round}`);
    assert.equal(await ordersRow("vulnerable", cookie, id), "Placed · Paid by card", `round ${round}`);
  }
});
