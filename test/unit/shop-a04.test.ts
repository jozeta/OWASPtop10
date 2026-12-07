// A04 on the shop: the shared lesson module (targets/shop/src/a04/). The catalogue's prices come from `products`; an
// order and its lines are written in one transaction; the Orders and order pages write money as the shop does
// (`sek()`, whose thousands separator is U+202F; a negative with U+2212) and escape every value; the fraud screening's test hook answers loopback only.
// The routes, the schema and the reset are the stack tier's (test/stack/a04-plumbing.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Request, Response } from "express";
import type { Pool } from "mysql2/promise";
import { A04_ITEMS, itemOf } from "../../targets/shop/src/a04/catalogue.ts";
import { MAX_ROWS_PER_SCOPE, ScopeFull, money, orderPage, ordersPage, placeOrder } from "../../targets/shop/src/a04/orders.ts";
import type { A04Order, NewOrder } from "../../targets/shop/src/a04/orders.ts";
import { html } from "../../targets/shop/src/views.ts";
import { SCREEN_MS, ScreeningDeclined, screenOrder, screeningHook } from "../../targets/shop/src/a04/screening.ts";
import { BASKET_CHANGED, checkoutPage, parsePriceForm } from "../../targets/shop/src/variants/client-trusted-price/checkout.ts";
import { chargeFor as vulnerableCharge } from "../../targets/shop/src/variants/client-trusted-price/vulnerable.ts";
import { chargeFor as naiveCharge } from "../../targets/shop/src/variants/client-trusted-price/naive.ts";
import { chargeFor as fixedCharge } from "../../targets/shop/src/variants/client-trusted-price/fixed.ts";
import { ENTER_WHOLE, basketPage, linesOf, parseQuantities, postedDetail, totalOf } from "../../targets/shop/src/variants/negative-quantity/basket.ts";
import { checkQuantities as vulnerableQuantities } from "../../targets/shop/src/variants/negative-quantity/vulnerable.ts";
import { checkQuantities as naiveQuantities } from "../../targets/shop/src/variants/negative-quantity/naive.ts";
import { checkQuantities as fixedQuantities } from "../../targets/shop/src/variants/negative-quantity/fixed.ts";
import { ALREADY_APPLIED, COUPONS_FULL, TOO_MANY_COUPONS, UNKNOWN_CODE, applyCoupon, claimCoupons, placeBasketOrder, basketPage as couponBasketPage, totalAfter } from "../../targets/shop/src/variants/coupon-stacking/basket.ts";
import type { Coupon } from "../../targets/shop/src/variants/coupon-stacking/basket.ts";
import { couponKey as vulnerableKey } from "../../targets/shop/src/variants/coupon-stacking/vulnerable.ts";
import { alreadyApplied as naiveApplied, couponKey as naiveKey } from "../../targets/shop/src/variants/coupon-stacking/naive.ts";
import { couponKey as fixedKey } from "../../targets/shop/src/variants/coupon-stacking/fixed.ts";
import { BASKET_EMPTY, CHECK_CARD, NOT_COMPLETED, capturePayment, cardDigits, payPage, paymentsOf, pendingOrder, placePending, basketPage as stepBasketPage } from "../../targets/shop/src/variants/checkout-step-skip/checkout.ts";
import type { Payments, PendingOrder } from "../../targets/shop/src/variants/checkout-step-skip/checkout.ts";
import { confirmPayment as vulnerableConfirm } from "../../targets/shop/src/variants/checkout-step-skip/vulnerable.ts";
import { confirmPayment as naiveConfirm } from "../../targets/shop/src/variants/checkout-step-skip/naive.ts";
import { confirmPayment as fixedConfirm, notPaid as fixedNotPaid } from "../../targets/shop/src/variants/checkout-step-skip/fixed.ts";
import { TooManyGrants } from "../../targets/shop/src/a02/club-ledger.ts";
import { buyNow, clubView, parseQty, parseReturn, refundOrder, returnForm } from "../../targets/shop/src/variants/points-after-refund/club.ts";
import type { ClubPoints, OnRefund, RefundedOrder } from "../../targets/shop/src/variants/points-after-refund/club.ts";
import { onRefund as vulnerableRefund } from "../../targets/shop/src/variants/points-after-refund/vulnerable.ts";
import { onRefund as naiveRefund } from "../../targets/shop/src/variants/points-after-refund/naive.ts";
import { onRefund as fixedRefund } from "../../targets/shop/src/variants/points-after-refund/fixed.ts";
import { TOO_LOW as GIFT_TOO_LOW, giftCardPage, giftCardsOf, parseBuy, recordPurchase } from "../../targets/shop/src/variants/gift-card-race/giftcard.ts";
import type { GiftCards } from "../../targets/shop/src/variants/gift-card-race/giftcard.ts";
import { payWithGiftCard as vulnerablePay } from "../../targets/shop/src/variants/gift-card-race/vulnerable.ts";
import { payWithGiftCard as naivePay } from "../../targets/shop/src/variants/gift-card-race/naive.ts";
import { payWithGiftCard as fixedPay } from "../../targets/shop/src/variants/gift-card-race/fixed.ts";

const NAV = { base: "/v/client-trusted-price/vulnerable", user: "anna.berg" };

test("the catalogue names the three products the lessons sell, as the shop's products table names them", () => {
  assert.deepEqual(A04_ITEMS, { "wool-blanket": "Wool blanket, fjord blue", "coffee-pot": "Enamel coffee pot", mittens: "Knitted mittens, grey" });
});

test("itemOf: the price comes from products.price_sek, read by the product's name", async () => {
  const asked: unknown[][] = [];
  const db = {
    execute: async (_sql: string, params: unknown[]) => {
      asked.push(params);
      return [params[0] === "Wool blanket, fjord blue" ? [{ price_sek: 1290 }] : [], []];
    },
  } as unknown as Pool;
  assert.deepEqual(await itemOf(db, "wool-blanket"), { slug: "wool-blanket", name: "Wool blanket, fjord blue", price: 1290 });
  assert.deepEqual(asked, [["Wool blanket, fjord blue"]]);
  assert.equal(await itemOf(db, "coffee-pot"), undefined, "no products row");
  assert.equal(await itemOf(db, "toString"), undefined, "not an item (no prototype keys)");
  assert.equal(await itemOf(db, "jacket"), undefined, "not an item");
  assert.equal(asked.length, 2, "an unknown slug asks nothing");
});

test("money: the shop's sek(), and a negative amount with a real minus sign", () => {
  assert.equal(money(1290), "1\u202f290 SEK");
  assert.equal(money(0), "0 SEK");
  assert.equal(money(-226), "−226 SEK");
  assert.equal(money(-1516), "\u22121\u202f516 SEK");
});

const ORDER: A04Order = {
  id: 5007,
  customer: "anna.berg",
  charged: -226,
  status: "placed",
  payment: "card",
  points: 0,
  created: new Date("2026-12-06T10:00:00"),
  lines: [
    { slug: "wool-blanket", name: "Wool blanket, fjord blue", qty: 1, unitPrice: 1290 },
    { slug: "coffee-pot", name: "<b>Enamel</b> coffee pot", qty: -4, unitPrice: 379 },
  ],
};

test("orderPage: a negative total as −226 SEK with the refund it means, each line's sum, and every value escaped", () => {
  const page = orderPage(NAV, ORDER);
  assert.match(page, /Order #5007/);
  assert.match(page, />Placed</);
  assert.match(page, /Paid by card/);
  assert.match(page, /−226 SEK/);
  assert.match(page, /We refund 226 SEK to your card\./);
  assert.match(page, /\u22121\u202f516 SEK/, "the coffee pot's line: −4 × 379");
  assert.ok(page.includes("&lt;b&gt;Enamel&lt;/b&gt; coffee pot"), "the line's name is escaped");
  assert.ok(!page.includes("<b>Enamel"), "no markup from a line's name");
  assert.ok(!page.includes("-226"), "no hyphen-minus");
  assert.match(page, /data-presenter-origin=/);
  assert.match(page, /\/static\/frame\.js/);
});

test("orderPage: a positive total has no refund line; extra markup goes after the order", () => {
  const page = orderPage(NAV, { ...ORDER, charged: 1290, lines: [ORDER.lines[0]!] }, undefined);
  assert.match(page, /1\u202f290 SEK/);
  assert.doesNotMatch(page, /We refund/);
  const extra = html`<form method="post" action="refund"><button type="submit" name="card">Refund to my card</button></form>`;
  const withExtra = orderPage(NAV, { ...ORDER, charged: 1290 }, extra);
  assert.ok(withExtra.indexOf("Refund to my card") > withExtra.indexOf("Order #5007"));
});

test("orderPage: the statuses and payments in the customer's words", () => {
  assert.match(orderPage(NAV, { ...ORDER, status: "pending", payment: "none" }), /Awaiting payment[\s\S]*Not paid/);
  assert.match(orderPage(NAV, { ...ORDER, status: "refunded", payment: "giftcard" }), /Refunded[\s\S]*Paid with gift card/);
});

test("ordersPage: none says No orders yet.; each order links to its page with its lines, status, payment and total", () => {
  assert.match(ordersPage(NAV, []), /No orders yet\./);
  const page = ordersPage(NAV, [ORDER, { ...ORDER, id: 5008, charged: 1, status: "pending", payment: "none" }]);
  assert.match(page, /href="\/v\/client-trusted-price\/vulnerable\/orders\/5007"/);
  assert.match(page, /#5008/);
  assert.match(page, /Wool blanket, fjord blue × 1/);
  assert.ok(page.includes("&lt;b&gt;Enamel&lt;/b&gt; coffee pot × −4"));
  assert.match(page, /−226 SEK/);
  assert.match(page, />1 SEK</);
  assert.match(page, /Awaiting payment/);
  assert.doesNotMatch(page, /No orders yet/);
});

/**
 * A pooled connection that records each statement's first three words and its parameters: the scope's row count is
 * `held`, an insert answers insert id 5011, and the statement numbered `failAt` (from 0) throws.
 */
function fakeConn(held = 0, failAt = -1) {
  const calls: string[] = [];
  const params: unknown[][] = [];
  let n = 0;
  const conn = {
    beginTransaction: async () => void calls.push("begin"),
    execute: async (sql: string, p: unknown[]) => {
      if (n++ === failAt) throw new Error("statement failed");
      calls.push(sql.split(" ").slice(0, 3).join(" "));
      params.push(p);
      return sql.startsWith("SELECT COUNT(*)") ? [[{ n: held }], []] : [{ insertId: 5011, affectedRows: 1 }, []];
    },
    commit: async () => void calls.push("commit"),
    rollback: async () => void calls.push("rollback"),
    release: () => void calls.push("release"),
  };
  return { calls, params, db: { getConnection: async () => conn } as unknown as Pool };
}
const MITTENS: NewOrder = { customer: "anna.berg", lines: [{ slug: "mittens", name: "Knitted mittens, grey", qty: 1, unitPrice: 449 }], charged: 449, status: "placed", payment: "giftcard" };

test("placeOrder: the scope's room checked, then the order and its lines in one transaction; the insert id is the order's number", async () => {
  const { calls, params, db } = fakeConn(MAX_ROWS_PER_SCOPE - 1);
  const id = await placeOrder(db, "client-trusted-price/vulnerable", {
    customer: "anna.berg",
    lines: [{ slug: "wool-blanket", name: "Wool blanket, fjord blue", qty: 1, unitPrice: 1 }],
    charged: 1,
    status: "placed",
    payment: "card",
  });
  assert.equal(id, 5011);
  assert.deepEqual(calls, ["begin", "SELECT COUNT(*) AS", "INSERT INTO nordvik_a04.a04_orders", "INSERT INTO nordvik_a04.a04_order_lines", "commit", "release"]);
  assert.deepEqual(params[0], ["client-trusted-price/vulnerable"]);
  assert.deepEqual(params[1], ["client-trusted-price/vulnerable", "anna.berg", 1, "placed", "card", 0]);
  assert.deepEqual(params[2], [5011, "wool-blanket", "Wool blanket, fjord blue", 1, 1]);
});

test("placeOrder: a scope already holding MAX_ROWS_PER_SCOPE orders is refused (503, a plain message), nothing written", async () => {
  assert.equal(MAX_ROWS_PER_SCOPE, 200);
  const { calls, db } = fakeConn(MAX_ROWS_PER_SCOPE);
  const refused = await placeOrder(db, "gift-card-race/vulnerable", MITTENS).then(
    () => assert.fail("placed past the bound"),
    (err: unknown) => err,
  );
  assert.ok(refused instanceof ScopeFull);
  assert.equal(refused.status, 503);
  assert.equal(refused.message, "The shop can't take more orders right now. Please try again later.");
  assert.deepEqual(calls, ["begin", "SELECT COUNT(*) AS", "rollback", "release"]);
});

test("placeOrder: a failed line insert rolls the order back and releases the connection", async () => {
  const { calls, db } = fakeConn(0, 2);
  await assert.rejects(placeOrder(db, "gift-card-race/fixed", MITTENS), /statement failed/);
  assert.deepEqual(calls, ["begin", "SELECT COUNT(*) AS", "INSERT INTO nordvik_a04.a04_orders", "rollback", "release"]);
});

test("placeOrder: an order needs one to ten lines and a known status and payment", async () => {
  const db = { getConnection: async () => assert.fail("no connection for a refused order") } as unknown as Pool;
  const line = { slug: "mittens", name: "Knitted mittens, grey", qty: 1, unitPrice: 449 };
  const base = { customer: "anna.berg", charged: 449, status: "placed", payment: "card" } as const;
  await assert.rejects(placeOrder(db, "s/m", { ...base, lines: [] }), RangeError);
  await assert.rejects(placeOrder(db, "s/m", { ...base, lines: Array(11).fill(line) }), RangeError);
  await assert.rejects(placeOrder(db, "s/m", { ...base, lines: [line], status: "shipped" as never }), RangeError);
  await assert.rejects(placeOrder(db, "s/m", { ...base, lines: [line], payment: "cash" as never }), RangeError);
});

/** A fake request from `address` and a response that records its answer. */
function hookCall(address: string, method = "POST") {
  const answer = { status: 200, body: "" };
  const req = { method, socket: { remoteAddress: address } } as unknown as Request;
  const res = {
    status(n: number) {
      answer.status = n;
      return this;
    },
    type() {
      return this;
    },
    send(b: string) {
      answer.body = b;
      return this;
    },
  } as unknown as Response;
  screeningHook(req, res);
  return answer;
}

test("the screening hook answers 404 off loopback and arms nothing", async () => {
  for (const address of ["10.68.0.20", "10.67.0.2", "::ffff:10.68.0.10", ""]) {
    assert.deepEqual(hookCall(address), { status: 404, body: "Not found" }, address);
  }
  const t = Date.now();
  await screenOrder();
  assert.ok(Date.now() - t >= SCREEN_MS - 5, "the screening takes SCREEN_MS");
});

test("the screening hook on loopback: the next screening is declined (after its wait), the one after passes; DELETE disarms", async () => {
  assert.equal(SCREEN_MS, 600);
  assert.deepEqual(hookCall("127.0.0.1"), { status: 200, body: "ok" });
  const t = Date.now();
  await assert.rejects(screenOrder(), ScreeningDeclined);
  assert.ok(Date.now() - t >= SCREEN_MS - 5);
  await screenOrder();
  assert.deepEqual(hookCall("::1"), { status: 200, body: "ok" });
  assert.deepEqual(hookCall("::ffff:127.0.0.1", "DELETE"), { status: 200, body: "ok" });
  await screenOrder();
});

// ---- client-trusted-price (Task 3): the plumbing's form parsing, and what each mode charges -------------------------

const BLANKET = { slug: "wool-blanket" as const, name: "Wool blanket, fjord blue", price: 1290 };

test("client-trusted-price: parsePriceForm reads item, qty 1..10 and price/total as whole numbers 0..1 000 000", () => {
  assert.deepEqual(parsePriceForm({ item: "wool-blanket", qty: "1", price: "1", total: "1290" }), { item: "wool-blanket", form: { qty: 1, price: 1, total: 1290 } });
  assert.deepEqual(parsePriceForm({ item: "wool-blanket", qty: "10" }), { item: "wool-blanket", form: { qty: 10 } });
  assert.deepEqual(parsePriceForm({ item: "wool-blanket", qty: "2", price: "0", total: "1000000" }), { item: "wool-blanket", form: { qty: 2, price: 0, total: 1_000_000 } });
  for (const bad of [
    { item: "wool-blanket", qty: "11", price: "1290" },
    { item: "wool-blanket", qty: "0", price: "1290" },
    { item: "wool-blanket", qty: "-1", price: "1290" },
    { item: "wool-blanket", qty: "1.5", price: "1290" },
    { item: "wool-blanket", price: "1290" },
    { item: "wool-blanket", qty: "1", price: "-1" },
    { item: "wool-blanket", qty: "1", price: "1e3" },
    { item: "wool-blanket", qty: "1", price: "" },
    { item: "wool-blanket", qty: "1", price: " 1" },
    { item: "wool-blanket", qty: "1", total: "2000001" },
    { item: "wool-blanket", qty: "1", total: "1000001" },
    { item: "toString", qty: "1", price: "1" },
    { qty: "1", price: "1" },
    { item: ["wool-blanket"], qty: "1", price: "1" },
    { item: "wool-blanket", qty: ["1"], price: "1" },
  ]) {
    assert.equal(parsePriceForm(bad), undefined, JSON.stringify(bad));
  }
  assert.equal(parsePriceForm(undefined), undefined);
});

test("client-trusted-price: Vulnerable charges the posted price, and no price is a changed basket", () => {
  assert.deepEqual(vulnerableCharge({ qty: 1, price: 1 }, BLANKET), { unitPrice: 1, charged: 1 });
  assert.deepEqual(vulnerableCharge({ qty: 2, price: 1290, total: 1 }, BLANKET), { unitPrice: 1290, charged: 2580 });
  assert.deepEqual(vulnerableCharge({ qty: 1 }, BLANKET), { error: BASKET_CHANGED });
});

test("client-trusted-price: Naive prices the line from the catalogue but charges the posted total; no total is a changed basket", () => {
  assert.deepEqual(naiveCharge({ qty: 1, price: 1 }, BLANKET), { error: BASKET_CHANGED });
  assert.deepEqual(naiveCharge({ qty: 1, price: 1290, total: 1 }, BLANKET), { unitPrice: 1290, charged: 1 });
  assert.deepEqual(naiveCharge({ qty: 1, price: 1, total: 1290 }, BLANKET), { unitPrice: 1290, charged: 1290 });
});

test("client-trusted-price: Fixed prices and charges from the catalogue and ignores the posted price and total", () => {
  assert.deepEqual(fixedCharge({ qty: 1, price: 1 }, BLANKET), { unitPrice: 1290, charged: 1290 });
  assert.deepEqual(fixedCharge({ qty: 1, price: 1290, total: 1 }, BLANKET), { unitPrice: 1290, charged: 1290 });
  assert.deepEqual(fixedCharge({ qty: 3 }, BLANKET), { unitPrice: 1290, charged: 3870 });
});

test("client-trusted-price: the checkout page posts item, qty, price and total as hidden fields, and says 1 290 SEK", () => {
  const page = checkoutPage({ base: "/v/client-trusted-price/fixed", user: "anna.berg" }, BLANKET);
  for (const [name, value] of [["item", "wool-blanket"], ["qty", "1"], ["price", "1290"], ["total", "1290"]]) {
    assert.match(page, new RegExp(`<input type="hidden" name="${name}" value="${value}">`), name);
  }
  assert.match(page, /<form method="post" action="checkout" autocomplete="off"/);
  assert.match(page, /<button type="submit">Place order<\/button>/);
  assert.match(page, /Wool blanket, fjord blue/);
  assert.match(page, /1\s290 SEK/);
  assert.doesNotMatch(page, /role="alert"/);
  assert.match(checkoutPage({ base: "/v/x/fixed", user: "anna.berg" }, BLANKET, BASKET_CHANGED), new RegExp(`<p class="alert" role="alert">${BASKET_CHANGED.replace(".", "\\.")}`));
});

// ---- negative-quantity (Task 4): the basket's quantity parsing, and what each mode lets through ---------------------

const POT = { slug: "coffee-pot" as const, name: "Enamel coffee pot", price: 379 };

test("negative-quantity: the trace's posted values drop control characters, then are cut to 16 characters", () => {
  assert.equal(postedDetail({ "qty-blanket": "-3", "qty-pot": "1" }), "qty-blanket=-3, qty-pot=1");
  assert.equal(postedDetail({ "qty-blanket": "1\r\n\u0007x\u0000", "qty-pot": "\u001b[31m2\u007f\u009b " }), "qty-blanket=1x, qty-pot=[31m2");
  assert.equal(postedDetail({ "qty-blanket": `${"\n".repeat(20)}${"9".repeat(20)}` }), `qty-blanket=${"9".repeat(16)}, qty-pot=`);
});

test("negative-quantity: parseQuantities reads qty-blanket and qty-pot as whole numbers -999..999, else Enter a whole number", () => {
  assert.deepEqual(parseQuantities({ "qty-blanket": "1", "qty-pot": "-4" }), { "wool-blanket": 1, "coffee-pot": -4 });
  assert.deepEqual(parseQuantities({ "qty-blanket": "999", "qty-pot": "-999" }), { "wool-blanket": 999, "coffee-pot": -999 });
  assert.deepEqual(parseQuantities({ "qty-blanket": "0", "qty-pot": "007" }), { "wool-blanket": 0, "coffee-pot": 7 });
  for (const bad of ["abc", "1.5", "-1000", "1000", "", " 1", "+1", "1e2", "--1", "0x1"]) {
    assert.equal(parseQuantities({ "qty-blanket": "1", "qty-pot": bad }), ENTER_WHOLE, bad);
    assert.equal(parseQuantities({ "qty-blanket": bad, "qty-pot": "1" }), ENTER_WHOLE, bad);
  }
  assert.equal(parseQuantities({ "qty-blanket": "1" }), ENTER_WHOLE);
  assert.equal(parseQuantities({ "qty-blanket": ["1"], "qty-pot": "1" }), ENTER_WHOLE);
  assert.equal(parseQuantities(undefined), ENTER_WHOLE);
  assert.equal(ENTER_WHOLE, "Enter a whole number.");
});

test("negative-quantity: linesOf drops 0 (and -0) and keeps the basket's order; totalOf sums qty × unit price", () => {
  const both = linesOf({ "wool-blanket": 1, "coffee-pot": -4 }, [BLANKET, POT]);
  assert.deepEqual(both, [
    { slug: "wool-blanket", name: "Wool blanket, fjord blue", qty: 1, unitPrice: 1290 },
    { slug: "coffee-pot", name: "Enamel coffee pot", qty: -4, unitPrice: 379 },
  ]);
  assert.equal(totalOf(both), -226);
  assert.deepEqual(linesOf({ "wool-blanket": 2, "coffee-pot": 0 }, [BLANKET, POT]), [{ slug: "wool-blanket", name: "Wool blanket, fjord blue", qty: 2, unitPrice: 1290 }]);
  assert.deepEqual(linesOf({ "wool-blanket": -0, "coffee-pot": 0 }, [BLANKET, POT]), []);
});

const basketLines = (blanket: number, pot: number) => linesOf({ "wool-blanket": blanket, "coffee-pot": pot }, [BLANKET, POT]);

test("negative-quantity: Vulnerable places any quantities", () => {
  assert.equal(vulnerableQuantities(basketLines(1, -4)), null);
  assert.equal(vulnerableQuantities(basketLines(1, -3)), null);
  assert.equal(vulnerableQuantities(basketLines(-999, 999)), null);
});

test("negative-quantity: Naive refuses only a total below 0, so -3 (153 SEK) still passes", () => {
  assert.equal(naiveQuantities(basketLines(1, -4)), "The order total can't be negative.");
  assert.equal(naiveQuantities(basketLines(1, -3)), null);
  assert.equal(totalOf(basketLines(1, -3)), 153);
  assert.equal(naiveQuantities(basketLines(2, 1)), null);
});

test("negative-quantity: Fixed allows only quantities 0 to 10", () => {
  assert.equal(fixedQuantities(basketLines(1, -4)), "Quantities are 0 to 10.");
  assert.equal(fixedQuantities(basketLines(1, -3)), "Quantities are 0 to 10.");
  assert.equal(fixedQuantities(basketLines(11, 1)), "Quantities are 0 to 10.");
  assert.equal(fixedQuantities(basketLines(2, 1)), null);
  assert.equal(fixedQuantities(basketLines(10, 0)), null);
});

test("negative-quantity: the basket page has the two quantity fields, the total and Place order; a refusal keeps what was typed", () => {
  const nav = { base: "/v/negative-quantity/vulnerable", user: "anna.berg" };
  const page = basketPage(nav, [BLANKET, POT]);
  assert.match(page, /<form method="post" action="basket" autocomplete="off"/);
  for (const name of ["qty-blanket", "qty-pot"]) {
    assert.match(page, new RegExp(`<input name="${name}" value="1" type="text" inputmode="numeric" class="qty-input" autocomplete="off"[^>]*data-1p-ignore`), name);
  }
  assert.match(page, /Wool blanket, fjord blue/);
  assert.match(page, /Enamel coffee pot/);
  assert.match(page, /Total <strong>1\s669 SEK<\/strong>/);
  assert.match(page, /<button type="submit">Place order<\/button>/);
  assert.doesNotMatch(page, /role="alert"/);
  const refused = basketPage(nav, [BLANKET, POT], { message: "The order total can't be negative.", typed: { "qty-blanket": "1", "qty-pot": '-4"><x' } });
  assert.match(refused, /<p class="alert" role="alert">The order total can(&#39;|&#x27;|')t be negative\.<\/p>/);
  assert.match(refused, /name="qty-pot" value="-4&quot;&gt;&lt;x"/);
  // The alert takes the saved card's line, so the refused page fits the Victim pane at 1920×950 too.
  assert.match(page, /saved card ending 4242/);
  assert.doesNotMatch(refused, /saved card ending 4242/);
});

// ---- coupon-stacking (Task 5): the key each mode applies a coupon under, and the plumbing around it -----------------

const WELCOME: Coupon = { id: 1, code: "WELCOME-300", amount: 300 };

test("coupon-stacking: Vulnerable's key is new for every request, Naive's is the typed spelling, Fixed's is the coupon", () => {
  const a = vulnerableKey("WELCOME-300", WELCOME);
  const b = vulnerableKey("WELCOME-300", WELCOME);
  assert.match(a, /^[0-9a-f-]{36}$/);
  assert.notEqual(a, b);
  assert.equal(naiveKey("WELCOME-300", WELCOME), "WELCOME-300");
  assert.equal(naiveKey("welcome-300", WELCOME), "welcome-300");
  assert.equal(naiveApplied("welcome-300"), "welcome-300 is already applied.");
  assert.equal(fixedKey("WELCOME-300", WELCOME), "coupon:1");
  assert.equal(fixedKey("wELCOME-300", WELCOME), "coupon:1");
  assert.equal(ALREADY_APPLIED, "This coupon is already applied.");
});

/**
 * A pool whose coupon lookup finds `found`, whose count says the customer holds `mine` and the scope `all`, and whose
 * insert throws a duplicate key when `duplicate`; it records each statement's first three words and its parameters.
 */
function couponDb(found: Coupon | undefined, opts: { mine?: number; all?: number; duplicate?: boolean } = {}) {
  const calls: string[] = [];
  const params: unknown[][] = [];
  const db = {
    execute: async (sql: string, p: unknown[]) => {
      calls.push(sql.split(" ").slice(0, 3).join(" "));
      params.push(p);
      if (sql.startsWith("SELECT id, code, amount")) return [found ? [found] : [], []];
      if (sql.startsWith("SELECT COUNT(*)")) return [[{ n: opts.all ?? opts.mine ?? 0, mine: opts.mine ?? 0 }], []];
      if (sql.startsWith("INSERT") && opts.duplicate) throw Object.assign(new Error("Duplicate entry"), { code: "ER_DUP_ENTRY", errno: 1062 });
      return [{ affectedRows: 1 }, []];
    },
  } as unknown as Pool;
  return { calls, params, db };
}
const INSERTED = "INSERT INTO nordvik_a04.a04_basket_coupons";

test("coupon-stacking: applyCoupon looks the code up, checks the room, then inserts under the mode's key", async () => {
  const { calls, params, db } = couponDb(WELCOME, { mine: 3, all: 3 });
  const r = await applyCoupon(db, "coupon-stacking/naive", "anna.berg", "welcome-300", naiveKey);
  assert.deepEqual(r, { kind: "applied", coupon: WELCOME });
  assert.deepEqual(calls, ["SELECT id, code,", "SELECT COUNT(*) AS", INSERTED]);
  assert.deepEqual(params[0], ["welcome-300"]);
  assert.deepEqual(params[2], ["coupon-stacking/naive", "anna.berg", 1, "welcome-300"]);
});

test("coupon-stacking: an unknown code, and a typed code over 32 characters (never looked up, P19), are unknown", async () => {
  const none = couponDb(undefined);
  assert.deepEqual(await applyCoupon(none.db, "coupon-stacking/fixed", "anna.berg", "SUMMER-500", fixedKey), { kind: "unknown" });
  assert.deepEqual(none.calls, ["SELECT id, code,"]);
  const long = couponDb(WELCOME);
  assert.deepEqual(await applyCoupon(long.db, "coupon-stacking/naive", "anna.berg", "W".repeat(33), naiveKey), { kind: "unknown" });
  assert.deepEqual(long.calls, []);
  const fits = couponDb(WELCOME);
  assert.equal((await applyCoupon(fits.db, "coupon-stacking/naive", "anna.berg", "W".repeat(32), naiveKey)).kind, "applied");
  // 32 characters of three bytes each are longer than the key's 64 bytes: refused, nothing inserted.
  const wide = couponDb(WELCOME);
  assert.deepEqual(await applyCoupon(wide.db, "coupon-stacking/naive", "anna.berg", "€".repeat(32), naiveKey), { kind: "unknown" });
  assert.ok(!wide.calls.includes(INSERTED));
});

test("coupon-stacking: the eleventh coupon is too many; a full scope is refused; a duplicate key is a duplicate", async () => {
  const ten = couponDb(WELCOME, { mine: 10, all: 10 });
  assert.deepEqual(await applyCoupon(ten.db, "coupon-stacking/vulnerable", "anna.berg", "WELCOME-300", vulnerableKey), { kind: "too-many" });
  assert.ok(!ten.calls.includes(INSERTED));
  const full = couponDb(WELCOME, { mine: 0, all: MAX_ROWS_PER_SCOPE });
  assert.deepEqual(await applyCoupon(full.db, "coupon-stacking/vulnerable", "anna.berg", "WELCOME-300", vulnerableKey), { kind: "scope-full" });
  assert.ok(!full.calls.includes(INSERTED));
  const dup = couponDb(WELCOME, { mine: 1, duplicate: true });
  assert.deepEqual(await applyCoupon(dup.db, "coupon-stacking/fixed", "anna.berg", "welcome-300", fixedKey), { kind: "duplicate" });
  assert.equal(UNKNOWN_CODE, "We don't know that code.");
  assert.equal(TOO_MANY_COUPONS, "A basket takes at most 10 coupons.");
  assert.match(COUPONS_FULL, /can't take more coupons/);
});

test("coupon-stacking: claimCoupons locks, deletes by key and commits in one transaction; a failure rolls back", async () => {
  const run = async (failDelete: boolean) => {
    const calls: string[] = [];
    const conn = {
      beginTransaction: async () => void calls.push("begin"),
      execute: async (sql: string) => {
        calls.push(sql.startsWith("SELECT") ? (sql.endsWith("FOR UPDATE OF b") ? "select for update" : "select") : sql.split(" ").slice(0, 1).join(" "));
        if (sql.startsWith("SELECT")) return [[{ apply_key: Buffer.from("coupon:1"), id: 1, code: "WELCOME-300", amount: 300 }], []];
        if (failDelete) throw new Error("statement failed");
        return [{ affectedRows: 1 }, []];
      },
      commit: async () => void calls.push("commit"),
      rollback: async () => void calls.push("rollback"),
      release: () => void calls.push("release"),
    };
    const db = { getConnection: async () => conn } as unknown as Pool;
    const result = await claimCoupons(db, "coupon-stacking/fixed", "anna.berg").catch((e: Error) => e.message);
    return { calls, result };
  };
  const ok = await run(false);
  assert.deepEqual(ok.calls, ["begin", "select for update", "DELETE", "commit", "release"]);
  assert.deepEqual(ok.result, [{ key: Buffer.from("coupon:1"), coupon: WELCOME }]);
  const failed = await run(true);
  assert.deepEqual(failed.calls, ["begin", "select for update", "DELETE", "rollback", "release"]);
  assert.equal(failed.result, "statement failed");
});

/** A pool for placeBasketOrder: the claim's connection finds `claimed` keys; the pool's own statements are recorded. */
function orderDb(keys: string[], opts: { restoreFails?: boolean } = {}) {
  const calls: string[] = [];
  const params: unknown[][] = [];
  const conn = {
    beginTransaction: async () => {},
    execute: async (sql: string) =>
      sql.startsWith("SELECT") ? [keys.map((k) => ({ apply_key: Buffer.from(k), id: 1, code: "WELCOME-300", amount: 300 })), []] : [{ affectedRows: 1 }, []],
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  };
  const db = {
    getConnection: async () => conn,
    execute: async (sql: string, p: unknown[]) => {
      calls.push(sql.split(" (")[0]!);
      params.push(p);
      if (opts.restoreFails) throw new Error("restore failed");
      return [{ affectedRows: keys.length }, []];
    },
  } as unknown as Pool;
  return { calls, params, db };
}

test("coupon-stacking: placeBasketOrder charges from the claimed coupons and leaves them out of the basket", async () => {
  const { calls, db } = orderDb(["coupon:1"]);
  const placed: number[] = [];
  const r = await placeBasketOrder(db, "coupon-stacking/fixed", "anna.berg", BLANKET, async (_db, _scope, o) => (placed.push(o.charged), 5001));
  assert.deepEqual(r, { id: 5001, applied: [WELCOME], charged: 990 });
  assert.deepEqual(placed, [990]);
  assert.deepEqual(calls, [], "nothing put back");
});

test("coupon-stacking: placeBasketOrder puts every claimed coupon back in one statement when the order fails, and rethrows", async () => {
  const { calls, params, db } = orderDb(["a", "b", "c"]);
  await assert.rejects(placeBasketOrder(db, "coupon-stacking/vulnerable", "anna.berg", BLANKET, async () => { throw new ScopeFull(); }), ScopeFull);
  assert.deepEqual(calls, ["INSERT IGNORE INTO nordvik_a04.a04_basket_coupons"]);
  assert.deepEqual(params[0], ["coupon-stacking/vulnerable", "anna.berg", 1, Buffer.from("a"), "coupon-stacking/vulnerable", "anna.berg", 1, Buffer.from("b"), "coupon-stacking/vulnerable", "anna.berg", 1, Buffer.from("c")]);
});

test("coupon-stacking: a failed restore is logged, and the order's own error is the one rethrown", async () => {
  const { db } = orderDb(["coupon:1"], { restoreFails: true });
  const logged: string[] = [];
  const original = new Error("order failed");
  await assert.rejects(
    placeBasketOrder(db, "coupon-stacking/fixed", "anna.berg", BLANKET, async () => { throw original; }, (m) => logged.push(m)),
    (err) => err === original,
  );
  assert.equal(logged.length, 1);
  assert.match(logged[0]!, /coupon-stacking\/fixed: 1 claimed coupon\(s\) of anna\.berg could not be put back: restore failed/);
});

test("coupon-stacking: no claimed coupons, nothing to put back", async () => {
  const { calls, db } = orderDb([]);
  await assert.rejects(placeBasketOrder(db, "coupon-stacking/fixed", "anna.berg", BLANKET, async () => { throw new ScopeFull(); }), ScopeFull);
  assert.deepEqual(calls, []);
});

test("coupon-stacking: the total takes each applied coupon off and never goes below 0", () => {
  assert.equal(totalAfter(1290, []), 1290);
  assert.equal(totalAfter(1290, [WELCOME, WELCOME, WELCOME, WELCOME]), 90);
  assert.equal(totalAfter(1290, Array<Coupon>(5).fill(WELCOME)), 0);
});

test("coupon-stacking: the basket page lists the blanket and each applied coupon, the coupon form and Place order; values escaped", () => {
  const nav = { base: "/v/coupon-stacking/vulnerable", user: "anna.berg" };
  const page = couponBasketPage(nav, BLANKET, [WELCOME, WELCOME, WELCOME, WELCOME]);
  assert.match(page, /<h1>Your basket<\/h1>/);
  assert.match(page, /Wool blanket, fjord blue/);
  assert.equal(page.match(/Coupon WELCOME-300<\/td><td class="num">−300 SEK<\/td>/g)?.length, 4);
  assert.match(page, /Total <strong>90 SEK<\/strong>/);
  // Absolute: a refusal is rendered at basket/coupon, where a relative action would post to basket/basket/coupon.
  assert.match(page, /<form method="post" action="\/v\/coupon-stacking\/vulnerable\/basket\/coupon"[^>]*autocomplete="off"/);
  assert.match(page, /<input name="coupon" type="text" autocomplete="off"[^>]*data-1p-ignore/);
  assert.match(page, /<button type="submit" name="apply">Apply<\/button>/);
  assert.match(page, /<form method="post" action="\/v\/coupon-stacking\/vulnerable\/basket"[^>]*>[\s\S]*<button type="submit">Place order<\/button>/);
  assert.doesNotMatch(page, /role="alert"/);
  const refused = couponBasketPage(nav, BLANKET, [], { message: "<b>x</b> is already applied." });
  assert.match(refused, /<p class="alert" role="alert">&lt;b&gt;x&lt;\/b&gt; is already applied\.<\/p>/);
  assert.match(refused, /Total <strong>1\s290 SEK<\/strong>/);
});

// --- checkout-step-skip ---

const PENDING: PendingOrder = { id: 5001, customer: "anna.berg", charged: 1290 };
const asked = (answer: boolean) => {
  const seen: Array<[number, number]> = [];
  const payments: Payments = { captured: async (id, amount) => (seen.push([id, amount]), answer) };
  return { seen, payments };
};
const withQuery = (query: Record<string, unknown>) => ({ query }) as unknown as Request;

test("checkout-step-skip: Vulnerable confirms any pending order, without asking about a payment", async () => {
  const { seen, payments } = asked(false);
  assert.equal(await vulnerableConfirm(withQuery({}), PENDING, payments), true);
  assert.deepEqual(seen, []);
});

test("checkout-step-skip: Naive confirms on Fjordpay's return flag alone (?status=paid)", async () => {
  const { seen, payments } = asked(false);
  assert.equal(await naiveConfirm(withQuery({}), PENDING, payments), false);
  assert.equal(await naiveConfirm(withQuery({ status: "failed" }), PENDING, payments), false);
  assert.equal(await naiveConfirm(withQuery({ status: ["paid", "paid"] }), PENDING, payments), false);
  assert.equal(await naiveConfirm(withQuery({ status: "paid" }), PENDING, payments), true);
  assert.deepEqual(seen, []);
});

test("checkout-step-skip: Fixed asks the shop's own payment record for this order and its amount, whatever the URL says", async () => {
  const no = asked(false);
  assert.equal(await fixedConfirm(withQuery({ status: "paid" }), PENDING, no.payments), false);
  assert.deepEqual(no.seen, [[5001, 1290]]);
  const yes = asked(true);
  assert.equal(await fixedConfirm(withQuery({}), PENDING, yes.payments), true);
  assert.equal(fixedNotPaid, "We haven't received your payment yet.");
  assert.equal(NOT_COMPLETED, "Your payment was not completed.");
});

test("checkout-step-skip: a card number is 12 to 19 digits, spaces allowed, and passes Luhn", () => {
  assert.equal(cardDigits("4111 1111 1111 1111"), "4111111111111111");
  assert.equal(cardDigits("4242424242424242"), "4242424242424242");
  for (const bad of ["4111 1111 1111 1112", "4111-1111-1111-1111", "41111", "", "4111 1111 1111 1111 1111 1", "abcd", undefined, ["4111111111111111"], 4111111111111111]) {
    assert.equal(cardDigits(bad), undefined, JSON.stringify(bad));
  }
  assert.equal(CHECK_CARD, "Check the card number.");
  assert.equal(BASKET_EMPTY, "Your basket is empty.");
});

/** A connection that records each statement by kind and answers from `answers`. */
function stepConn(answers: { pending?: Array<Record<string, unknown>>; locked?: Array<Record<string, unknown>>; paid?: number; count?: number; lock?: number; failRelease?: boolean; failRollback?: boolean; failInsert?: boolean }) {
  const calls: string[] = [];
  const params: unknown[][] = [];
  const conn = {
    beginTransaction: async () => void calls.push("begin"),
    execute: async (sql: string, p: unknown[] = []) => {
      const word =
        sql.startsWith("SELECT GET_LOCK") ? "get lock"
        : sql.startsWith("SELECT RELEASE_LOCK") ? "release lock"
        : sql.includes("FOR UPDATE") ? "select for update"
        : sql.startsWith("SELECT COUNT(*) AS n, ") ? "count payments"
        : sql.startsWith("SELECT COUNT(*)") ? "count orders"
        : sql.startsWith("SELECT") ? "select pending"
        : sql.split(" ").slice(0, 3).join(" ");
      calls.push(word);
      params.push(p);
      if (word === "get lock") return [[{ got: answers.lock ?? 1 }], []];
      if (word === "release lock") {
        if (answers.failRelease) throw new Error("connection lost");
        return [[{ released: 1 }], []];
      }
      if (answers.failInsert && word.startsWith("INSERT")) throw new Error("insert failed");
      if (word === "select pending") return [answers.pending ?? [], []];
      if (word === "select for update") return [answers.locked ?? [], []];
      if (word === "count payments") return [[{ n: answers.count ?? 0, mine: answers.paid ?? 0 }], []];
      if (word === "count orders") return [[{ n: 0 }], []];
      return [{ insertId: 5002, affectedRows: 1 }, []];
    },
    commit: async () => void calls.push("commit"),
    rollback: async () => {
      calls.push("rollback");
      if (answers.failRollback) throw new Error("connection lost");
    },
    release: () => void calls.push("release"),
    destroy: () => void calls.push("destroy"),
  };
  return { calls, params, db: { getConnection: async () => conn } as unknown as Pool };
}

test("checkout-step-skip: pendingOrder takes a lock per customer, reuses the newest pending order, else creates one", async () => {
  const found = stepConn({ pending: [{ id: 5001, customer: "anna.berg", charged: 1290 }] });
  assert.deepEqual(await pendingOrder(found.db, "checkout-step-skip/vulnerable", "anna.berg", BLANKET), PENDING);
  assert.deepEqual(found.calls, ["get lock", "select pending", "release lock", "release"]);
  assert.match(String(found.params[0]?.[0]), /^a04-pending:[0-9a-f]{40}$/);
  assert.deepEqual(found.params[1], ["checkout-step-skip/vulnerable", "anna.berg"]);

  const created = stepConn({});
  assert.deepEqual(await pendingOrder(created.db, "checkout-step-skip/fixed", "anna.berg", BLANKET), { id: 5002, customer: "anna.berg", charged: 1290 });
  assert.deepEqual(created.calls, ["get lock", "select pending", "begin", "count orders", "INSERT INTO nordvik_a04.a04_orders", "INSERT INTO nordvik_a04.a04_order_lines", "commit", "release lock", "release"]);
  assert.deepEqual(created.params[3], ["checkout-step-skip/fixed", "anna.berg", 1290, "pending", "none", 0]);

  const busy = stepConn({ lock: 0 });
  await assert.rejects(pendingOrder(busy.db, "checkout-step-skip/fixed", "anna.berg", BLANKET), /busy/);
  assert.deepEqual(busy.calls, ["get lock", "release"]);
});

test("checkout-step-skip: pendingOrder destroys its connection when RELEASE_LOCK or the rollback fails, never pools it", async () => {
  // A connection that may still hold the customer's lock (or an open transaction) must not go back to the pool, where
  // every later pay page of hers would wait on that lock: destroying it ends its session, and MySQL frees the lock.
  const unreleased = stepConn({ pending: [{ id: 5001, customer: "anna.berg", charged: 1290 }], failRelease: true });
  assert.deepEqual(await pendingOrder(unreleased.db, "checkout-step-skip/fixed", "anna.berg", BLANKET), PENDING);
  assert.deepEqual(unreleased.calls, ["get lock", "select pending", "release lock", "destroy"]);

  const unrolled = stepConn({ failInsert: true, failRollback: true });
  await assert.rejects(pendingOrder(unrolled.db, "checkout-step-skip/fixed", "anna.berg", BLANKET), /insert failed/);
  assert.deepEqual(unrolled.calls, ["get lock", "select pending", "begin", "count orders", "INSERT INTO nordvik_a04.a04_orders", "rollback", "release lock", "destroy"]);

  // A failed insert whose rollback works: the connection is clean and goes back to the pool.
  const rolled = stepConn({ failInsert: true });
  await assert.rejects(pendingOrder(rolled.db, "checkout-step-skip/fixed", "anna.berg", BLANKET), /insert failed/);
  assert.deepEqual(rolled.calls, ["get lock", "select pending", "begin", "count orders", "INSERT INTO nordvik_a04.a04_orders", "rollback", "release lock", "release"]);
});

test("checkout-step-skip: capturePayment locks the pending order, records one captured payment for its amount, and commits", async () => {
  const ok = stepConn({ locked: [{ id: 5001, customer: "anna.berg", charged: 1290 }] });
  assert.deepEqual(await capturePayment(ok.db, "checkout-step-skip/fixed", "anna.berg"), { kind: "captured", order: PENDING });
  assert.deepEqual(ok.calls, ["begin", "select for update", "count payments", "INSERT INTO nordvik_a04.a04_payments", "commit", "release"]);
  assert.deepEqual(ok.params[0], ["checkout-step-skip/fixed", "anna.berg"]);
  assert.deepEqual(ok.params[1], [5001, "checkout-step-skip/fixed"]);
  assert.deepEqual(ok.params[2], ["checkout-step-skip/fixed", 5001, 1290]);

  const twice = stepConn({ locked: [{ id: 5001, customer: "anna.berg", charged: 1290 }], paid: 1 });
  assert.deepEqual(await capturePayment(twice.db, "checkout-step-skip/fixed", "anna.berg"), { kind: "already", order: PENDING });
  assert.deepEqual(twice.calls, ["begin", "select for update", "count payments", "commit", "release"]);

  const none = stepConn({});
  assert.deepEqual(await capturePayment(none.db, "checkout-step-skip/fixed", "anna.berg"), { kind: "empty" });
  assert.deepEqual(none.calls, ["begin", "select for update", "commit", "release"]);

  const full = stepConn({ locked: [{ id: 5001, customer: "anna.berg", charged: 1290 }], count: MAX_ROWS_PER_SCOPE });
  await assert.rejects(capturePayment(full.db, "checkout-step-skip/fixed", "anna.berg"), ScopeFull);
  assert.deepEqual(full.calls, ["begin", "select for update", "count payments", "rollback", "release"]);
});

test("checkout-step-skip: paymentsOf asks for a captured payment of exactly that order and amount in the mode", async () => {
  const seen: unknown[][] = [];
  const db = { execute: async (sql: string, p: unknown[]) => (seen.push([sql, p]), [p[2] === 1290 ? [{ one: 1 }] : [], []]) } as unknown as Pool;
  const payments = paymentsOf(db, "checkout-step-skip/fixed");
  assert.equal(await payments.captured(5001, 1290), true);
  assert.equal(await payments.captured(5001, 1291), false);
  assert.match(String(seen[0]?.[0]), /FROM nordvik_a04\.a04_payments WHERE scope = \? AND order_id = \? AND amount = \? AND status = 'captured'/);
  assert.deepEqual(seen[0]?.[1], ["checkout-step-skip/fixed", 5001, 1290]);
});

test("checkout-step-skip: placePending places only a pending order, once (a conditional UPDATE)", async () => {
  const seen: unknown[][] = [];
  let rows = 1;
  const db = { execute: async (sql: string, p: unknown[]) => (seen.push([sql, p]), [{ affectedRows: rows }, []]) } as unknown as Pool;
  assert.equal(await placePending(db, "checkout-step-skip/naive", 5001), true);
  assert.match(String(seen[0]?.[0]), /^UPDATE nordvik_a04\.a04_orders SET status = 'placed', payment = 'card' WHERE scope = \? AND id = \? AND status = 'pending'$/);
  assert.deepEqual(seen[0]?.[1], ["checkout-step-skip/naive", 5001]);
  rows = 0;
  assert.equal(await placePending(db, "checkout-step-skip/naive", 5001), false);
});

test("checkout-step-skip: Fjordpay's page names the order and amount, has the quiet card field and Pay; the basket links to it", () => {
  const nav = { base: "/v/checkout-step-skip/fixed", user: "anna.berg" };
  const page = payPage(nav, PENDING, BLANKET);
  assert.match(page, /Fjordpay/);
  assert.match(page, /Order #5001/);
  assert.match(page, /<form method="post" action="[^"]*checkout\/pay"[^>]*autocomplete="off"/);
  assert.match(page, /<input name="cardnumber" inputmode="numeric" maxlength="23" autocomplete="off"[^>]*data-1p-ignore/);
  assert.match(page, /<button type="submit">Pay 1\s290 SEK<\/button>/);
  assert.doesNotMatch(page, /role="alert"/);
  assert.match(payPage(nav, PENDING, BLANKET, "<b>x</b>"), /<p class="alert" role="alert">&lt;b&gt;x&lt;\/b&gt;<\/p>/);
  const basket = stepBasketPage(nav, BLANKET);
  assert.match(basket, /<h1>Your basket<\/h1>[\s\S]*Wool blanket, fjord blue[\s\S]*Total <strong>1\s290 SEK<\/strong>/);
  assert.match(basket, /<a class="button" href="\/v\/checkout-step-skip\/fixed\/checkout\/pay">Go to payment<\/a>/);
});

// ---- points-after-refund ------------------------------------------------------------------------------------------

const REFUNDED: RefundedOrder = { id: 5001, customer: "anna.berg", charged: 1290, points: 1290 };

/** A ClubPoints that records what was taken back. */
function takenBack() {
  const taken: Array<[number, string]> = [];
  const points: ClubPoints = { revoke: async (n, reason) => void taken.push([n, reason]) };
  return { taken, points };
}

test("points-after-refund: Vulnerable takes nothing back, whatever the refund goes to", async () => {
  for (const to of ["card", "credit"] as const) {
    const { taken, points } = takenBack();
    await vulnerableRefund(REFUNDED, to, points);
    assert.deepEqual(taken, [], to);
  }
});

test("points-after-refund: Naive takes the order's points back for a refund to the card only; store credit keeps them", async () => {
  const card = takenBack();
  await naiveRefund(REFUNDED, "card", card.points);
  assert.deepEqual(card.taken, [[1290, "refund of order #5001"]]);
  const credit = takenBack();
  await naiveRefund(REFUNDED, "credit", credit.points);
  assert.deepEqual(credit.taken, []);
});

test("points-after-refund: Fixed takes the order's points back for every refund", async () => {
  for (const to of ["card", "credit"] as const) {
    const { taken, points } = takenBack();
    await fixedRefund(REFUNDED, to, points);
    assert.deepEqual(taken, [[1290, "refund of order #5001"]], to);
  }
});

test("points-after-refund: parseQty reads 1 to 10 as typed; parseReturn needs a reason and exactly one of the two buttons", () => {
  for (const [raw, qty] of [["1", 1], ["10", 10], [" 2 ", 2], ["01", 1]] as const) assert.equal(parseQty(raw), qty, raw);
  for (const raw of ["0", "11", "-1", "1.5", "1e1", "", "abc", ["1"], undefined, 1]) assert.equal(parseQty(raw), undefined, String(raw));
  assert.deepEqual(parseReturn({ reason: " Changed my mind ", card: "card" }), { to: "card", reason: "Changed my mind" });
  assert.deepEqual(parseReturn({ reason: "Too warm", credit: "credit" }), { to: "credit", reason: "Too warm" });
  for (const bad of [{ reason: "x" }, { reason: "x", card: "card", credit: "credit" }, { reason: "", card: "card" }, { reason: "   ", card: "card" }, { reason: ["x"], card: "card" }, { reason: "x".repeat(201), card: "card" }, undefined]) {
    assert.equal(parseReturn(bad as never), undefined, JSON.stringify(bad));
  }
});

/** A pool whose one connection records the statements of buyNow and refundOrder. */
function clubConn(answers: { updated?: number; order?: Array<Record<string, unknown>>; credits?: number; mine?: number; orders?: number } = {}) {
  const calls: string[] = [];
  const params: unknown[][] = [];
  const conn = {
    beginTransaction: async () => void calls.push("begin"),
    execute: async (sql: string, p: unknown[] = []) => {
      const word =
        sql.startsWith("UPDATE nordvik_a04.a04_orders") ? "refund order"
        : sql.startsWith("SELECT id, customer, charged, points") ? "read order"
        : sql.includes("FROM nordvik_a04.a04_store_credit") ? "count credit"
        : sql.startsWith("INSERT INTO nordvik_a04.a04_store_credit") ? "add credit"
        : sql.startsWith("SELECT COUNT(*)") ? "count orders"
        : sql.split(" ").slice(0, 3).join(" ");
      calls.push(word);
      params.push(p);
      if (word === "refund order") return [{ affectedRows: answers.updated ?? 1 }, []];
      if (word === "read order") return [answers.order ?? [{ id: 5001, customer: "anna.berg", charged: 1290, points: 1290 }], []];
      if (word === "count credit") return [[{ n: answers.credits ?? 0, mine: answers.mine ?? 0 }], []];
      if (word === "count orders") return [[{ n: answers.orders ?? 0 }], []];
      return [{ insertId: 5001, affectedRows: 1 }, []];
    },
    commit: async () => void calls.push("commit"),
    rollback: async () => void calls.push("rollback"),
    release: () => void calls.push("release"),
  };
  return { calls, params, db: { getConnection: async () => conn } as unknown as Pool };
}

const PAR_SCOPE = "points-after-refund/fixed";

test("points-after-refund: buyNow writes the order (1 point per krona) and grants its points in one transaction", async () => {
  const ok = clubConn();
  const granted: unknown[][] = [];
  const grant = async (...a: unknown[]) => void granted.push(a);
  assert.equal(await buyNow(ok.db, grant, PAR_SCOPE, "anna.berg", BLANKET, 2), 5001);
  assert.deepEqual(ok.calls, ["begin", "count orders", "INSERT INTO nordvik_a04.a04_orders", "INSERT INTO nordvik_a04.a04_order_lines", "commit", "release"]);
  assert.deepEqual(ok.params[1], [PAR_SCOPE, "anna.berg", 2580, "placed", "card", 2580]);
  assert.deepEqual(granted, [[2580, "order #5001"]]);

  const refused = clubConn();
  await assert.rejects(
    buyNow(refused.db, async () => { throw new TooManyGrants(); }, PAR_SCOPE, "anna.berg", BLANKET, 1),
    TooManyGrants,
  );
  assert.deepEqual(refused.calls.slice(-2), ["rollback", "release"], "no order without its points");

  const full = clubConn({ orders: MAX_ROWS_PER_SCOPE });
  await assert.rejects(buyNow(full.db, grant, PAR_SCOPE, "anna.berg", BLANKET, 1), ScopeFull);
  assert.deepEqual(full.calls, ["begin", "count orders", "rollback", "release"]);
});

test("points-after-refund: refundOrder marks the order refunded in one conditional UPDATE, then asks the mode, then commits", async () => {
  const card = clubConn();
  const asked: unknown[][] = [];
  const onRefund: OnRefund = async (...a) => void asked.push(a);
  const { points } = takenBack();
  assert.deepEqual(await refundOrder(card.db, PAR_SCOPE, "anna.berg", 5001, "card", onRefund, points), REFUNDED);
  assert.deepEqual(card.calls, ["begin", "refund order", "read order", "commit", "release"]);
  assert.deepEqual(card.params[0], [PAR_SCOPE, "anna.berg", 5001]);
  assert.deepEqual(asked, [[REFUNDED, "card", points]]);

  const credit = clubConn();
  assert.deepEqual(await refundOrder(credit.db, PAR_SCOPE, "anna.berg", 5001, "credit", onRefund, points), REFUNDED);
  assert.deepEqual(credit.calls, ["begin", "refund order", "read order", "count credit", "add credit", "commit", "release"]);
  assert.deepEqual(credit.params[3], [PAR_SCOPE, "anna.berg", 1290, 1290]);
});

test("points-after-refund: an order refunded already asks nothing; a mode that fails rolls the refund back; a full credit scope is refused", async () => {
  const onRefund: OnRefund = async () => assert.fail("not asked");
  const { points } = takenBack();
  const twice = clubConn({ updated: 0 });
  assert.equal(await refundOrder(twice.db, PAR_SCOPE, "anna.berg", 5001, "card", onRefund, points), undefined);
  assert.deepEqual(twice.calls, ["begin", "refund order", "rollback", "release"]);

  const failing = clubConn();
  await assert.rejects(
    refundOrder(failing.db, PAR_SCOPE, "anna.berg", 5001, "card", async () => { throw new TooManyGrants(); }, points),
    TooManyGrants,
  );
  assert.deepEqual(failing.calls, ["begin", "refund order", "read order", "rollback", "release"]);

  const full = clubConn({ credits: MAX_ROWS_PER_SCOPE });
  await assert.rejects(refundOrder(full.db, PAR_SCOPE, "anna.berg", 5001, "credit", onRefund, points), ScopeFull);
  assert.deepEqual(full.calls, ["begin", "refund order", "read order", "count credit", "rollback", "release"]);
  const mine = clubConn({ credits: MAX_ROWS_PER_SCOPE, mine: 1 });
  await assert.rejects(refundOrder(mine.db, PAR_SCOPE, "anna.berg", 5001, "credit", onRefund, points), /not asked/, "her own row may grow");
});

test("points-after-refund: the Club page shows points, tier, store credit, the notice, and the Members' pick with a quiet qty field", () => {
  const nav = { base: "/v/points-after-refund/fixed", user: "anna.berg" };
  const page = clubView(nav, { name: "Anna Berg", points: 5410, tier: "Silver", credit: 1290, item: BLANKET, notice: "Refunded <1 290 SEK> to your card." });
  assert.match(page, /<h1>Nordvik Club<\/h1>/);
  assert.match(page, /<span class="stat-label">Club points<\/span><span class="stat-value">5\s410<\/span>/);
  assert.match(page, /<span class="stat-label">Tier<\/span><span class="stat-value">Silver<\/span>/);
  assert.match(page, /<span class="stat-label">Store credit<\/span><span class="stat-value">1\s290 SEK<\/span>/);
  assert.match(page, /<p class="check-result" role="status">Refunded &lt;1 290 SEK&gt; to your card\.<\/p>/);
  assert.match(page, /Members(&#39;|&#x27;|')? pick[\s\S]*Wool blanket, fjord blue[\s\S]*1\s290 SEK/);
  assert.match(page, /<form method="post" action="\/v\/points-after-refund\/fixed\/club\/buy"[^>]*autocomplete="off"/);
  assert.match(page, /<input name="qty" class="qty-input" inputmode="numeric" maxlength="2" value="1" autocomplete="off"[^>]*data-1p-ignore/);
  assert.match(page, /<button type="submit">Buy now<\/button>/);
  assert.doesNotMatch(clubView(nav, { name: "A", points: 0, tier: "Bronze", credit: 0, item: BLANKET }), /role="status"|role="alert"/);
  assert.match(clubView(nav, { name: "A", points: 0, tier: "Bronze", credit: 0, item: BLANKET, alert: "<x>" }), /<p class="alert" role="alert">&lt;x&gt;<\/p>/);
});

test("points-after-refund: a placed order's page shows its points and the return form with the card and credit buttons; a refunded one neither", () => {
  const nav = { base: "/v/points-after-refund/naive", user: "anna.berg" };
  const placed: A04Order = {
    id: 5001,
    customer: "anna.berg",
    charged: 1290,
    status: "placed",
    payment: "card",
    points: 1290,
    created: new Date(2026, 11, 6),
    lines: [{ slug: "wool-blanket", name: "Wool blanket, fjord blue", qty: 1, unitPrice: 1290 }],
  };
  const extra = String(returnForm(nav, placed));
  assert.match(extra, /\+1\s290 Club points/);
  assert.match(extra, /<form method="post" action="\/v\/points-after-refund\/naive\/orders\/5001\/refund"[^>]*autocomplete="off"/);
  assert.match(extra, /<input name="reason" maxlength="200" autocomplete="off"[^>]*data-1p-ignore/);
  assert.match(extra, /<button type="submit" name="card" value="card">Refund to my card<\/button>/);
  assert.match(extra, /<button type="submit" name="credit" value="credit" class="secondary">Refund as store credit<\/button>/);
  assert.match(String(returnForm(nav, placed, "<x>")), /<p class="alert" role="alert">&lt;x&gt;<\/p>/);
  assert.equal(String(returnForm(nav, { ...placed, status: "refunded" })), "");
});

// --- gift-card-race (Task 8) ---

/** An in-memory card store whose reads and writes each take a turn of the event loop, as the database's do. */
function memoryCards(start = 500) {
  const cards = new Map<string, number>([["GC-2611-7305", start]]);
  const turn = () => new Promise<void>((r) => setImmediate(r));
  const store: GiftCards = {
    async balance(code) {
      await turn();
      return cards.get(code);
    },
    async setBalance(code, n) {
      await turn();
      cards.set(code, n);
    },
    async debitIfEnough(code, amount) {
      await turn();
      const n = cards.get(code);
      if (n === undefined || n < amount) return false;
      cards.set(code, n - amount);
      return true;
    },
    async credit(code, amount) {
      await turn();
      cards.set(code, (cards.get(code) ?? 0) + amount);
    },
  };
  return { store, balance: () => cards.get("GC-2611-7305") };
}
const screenFor = (ms: number) => () => new Promise<void>((r) => setTimeout(r, ms));
const declined = async () => {
  await new Promise((r) => setTimeout(r, 5));
  throw new ScreeningDeclined();
};
const IN_PROGRESS = { ok: false, status: 409, message: "A payment is already in progress." };
const GC = "GC-2611-7305";

test("gift-card-race: Vulnerable pays twice at the same moment with one balance: both taken, the balance written once (51)", async () => {
  const { store, balance } = memoryCards();
  const both = await Promise.all([0, 1].map(() => vulnerablePay(store, GC, 449, "s1", screenFor(20))));
  assert.deepEqual(both, [{ ok: true }, { ok: true }]);
  assert.equal(balance(), 51);
  assert.deepEqual(await vulnerablePay(store, GC, 449, "s1", screenFor(1)), GIFT_TOO_LOW, "one after the other: too low");
  assert.equal(GIFT_TOO_LOW.message, "The gift card balance is too low.");
});

test("gift-card-race: Naive refuses a second payment in the same session (409) but not in another; the lock is free after a decline", async () => {
  const one = memoryCards();
  const same = await Promise.all([0, 1].map(() => naivePay(one.store, GC, 449, "s1", screenFor(20))));
  assert.deepEqual(same, [{ ok: true }, IN_PROGRESS]);
  assert.equal(one.balance(), 51);

  const two = memoryCards();
  const sessions = await Promise.all(["s1", "s2"].map((s) => naivePay(two.store, GC, 449, s, screenFor(20))));
  assert.deepEqual(sessions, [{ ok: true }, { ok: true }]);
  assert.equal(two.balance(), 51, "two sessions: two orders, one debit");

  const after = memoryCards();
  await assert.rejects(naivePay(after.store, GC, 449, "s1", declined), ScreeningDeclined);
  assert.deepEqual(await naivePay(after.store, GC, 449, "s1", screenFor(1)), { ok: true }, "the session's lock was released");
  assert.equal(after.balance(), 51);
});

test("gift-card-race: Fixed takes the balance in one step before the screening: one of two is too low; a decline puts it back", async () => {
  const { store, balance } = memoryCards();
  const both = await Promise.all(["s1", "s2"].map((s) => fixedPay(store, GC, 449, s, screenFor(20))));
  assert.deepEqual(both, [{ ok: true }, GIFT_TOO_LOW]);
  assert.equal(balance(), 51);

  const honest = memoryCards();
  assert.deepEqual(await fixedPay(honest.store, GC, 449, "s1", screenFor(1)), { ok: true });
  assert.equal(honest.balance(), 51);

  const back = memoryCards();
  await assert.rejects(fixedPay(back.store, GC, 449, "s1", declined), ScreeningDeclined);
  assert.equal(back.balance(), 500, "credited back");
});

test("gift-card-race: Fixed keeps the screening's decline (the 402) when putting the money back fails, and logs the failure", async (t) => {
  const { store } = memoryCards();
  const failing = { ...store, credit: async () => Promise.reject(new Error("the database went away")) };
  const logged = t.mock.method(console, "error", () => {});
  await assert.rejects(fixedPay(failing, GC, 449, "s1", declined), ScreeningDeclined);
  assert.equal(logged.mock.callCount(), 1);
  assert.match(String(logged.mock.calls[0]!.arguments[0]), /gift-card-race: putting the payment back on the card failed/);
});

test("gift-card-race: parseBuy reads a catalogue item and a trimmed code of letters, digits and dashes up to 32", () => {
  assert.deepEqual(parseBuy({ item: "mittens", giftcard: " GC-2611-7305 " }), { item: "mittens", code: GC });
  assert.deepEqual(parseBuy({ item: "toString", giftcard: GC }), { code: GC });
  for (const bad of ["", "   ", "x".repeat(33), "GC 2611", "GC-2611'--", ["GC-2611-7305"], 7305]) {
    assert.equal(parseBuy({ item: "mittens", giftcard: bad }).code, undefined, JSON.stringify(bad));
  }
  assert.deepEqual(parseBuy(undefined), {});
});

/** A pool that records statements and answers counts and updates. */
function giftConn(answers: { affected?: number; orders?: number; history?: number } = {}) {
  const calls: string[] = [];
  const params: unknown[][] = [];
  const execute = async (sql: string, p: unknown[] = []) => {
    const word =
      sql.includes("COUNT(*)") && sql.includes("a04_orders") ? "count orders"
      : sql.includes("COUNT(*)") && sql.includes("a04_giftcard_history") ? "count history"
      : sql.split(" ").slice(0, 3).join(" ");
    calls.push(word);
    params.push(p);
    if (word === "count orders") return [[{ n: answers.orders ?? 0 }], []];
    if (word === "count history") return [[{ n: answers.history ?? 0 }], []];
    if (sql.startsWith("SELECT balance")) return [[{ balance: 500 }], []];
    return [{ insertId: 5001, affectedRows: answers.affected ?? 1 }, []];
  };
  const conn = {
    execute,
    beginTransaction: async () => void calls.push("begin"),
    commit: async () => void calls.push("commit"),
    rollback: async () => void calls.push("rollback"),
    release: () => void calls.push("release"),
  };
  return { calls, params, db: { execute, getConnection: async () => conn } as unknown as Pool };
}

const MITTENS_ITEM = { slug: "mittens" as const, name: "Knitted mittens, grey", price: 449 };

test("gift-card-race: giftCardsOf reads and writes only the customer's card in the mode; debitIfEnough is one conditional UPDATE", async () => {
  const scope = "gift-card-race/fixed";
  const c = giftConn();
  const cards = giftCardsOf(c.db, scope, "anna.berg");
  assert.equal(await cards.balance(GC), 500);
  await cards.setBalance(GC, 51);
  assert.equal(await cards.debitIfEnough(GC, 449), true);
  await cards.credit(GC, 449);
  assert.deepEqual(c.params, [[scope, "anna.berg", GC], [51, scope, "anna.berg", GC], [449, scope, "anna.berg", GC, 449], [449, scope, "anna.berg", GC]]);
  const none = giftConn({ affected: 0 });
  assert.equal(await giftCardsOf(none.db, scope, "anna.berg").debitIfEnough(GC, 449), false);
});

test("gift-card-race: recordPurchase writes the order and its −449 history line in one transaction, within the scope's bounds", async () => {
  const scope = "gift-card-race/vulnerable";
  const ok = giftConn();
  assert.equal(await recordPurchase(ok.db, scope, "anna.berg", GC, MITTENS_ITEM), 5001);
  assert.deepEqual(ok.calls, ["begin", "count orders", "INSERT INTO nordvik_a04.a04_orders", "INSERT INTO nordvik_a04.a04_order_lines", "count history", "INSERT INTO nordvik_a04.a04_giftcard_history", "commit", "release"]);
  assert.deepEqual(ok.params[1], [scope, "anna.berg", 449, "placed", "giftcard", 0]);
  assert.deepEqual(ok.params[4], [scope, GC, -449, 5001]);
  const full = giftConn({ history: MAX_ROWS_PER_SCOPE });
  await assert.rejects(recordPurchase(full.db, scope, "anna.berg", GC, MITTENS_ITEM), ScopeFull);
  assert.deepEqual(full.calls.slice(-2), ["rollback", "release"]);
  assert.ok(!full.calls.includes("commit"));
});

test("gift-card-race: the page shows the balance, the card, a quiet gift card field and Buy, and the history newest first", () => {
  const nav = { base: "/v/gift-card-race/vulnerable", user: "anna.berg" };
  const at = new Date(2026, 11, 6, 14, 3);
  const page = giftCardPage(nav, {
    item: MITTENS_ITEM,
    card: { code: GC, balance: 51, history: [{ delta: -449, orderId: 5002, at }, { delta: -449, orderId: 5001, at }, { delta: 500, orderId: null, at: new Date(2026, 10, 26, 10, 0) }] },
    notice: "Thank you! <Order>",
  });
  assert.match(page, /<h1>Gift card GC-2611-7305<\/h1><p class="order-total">Balance <strong>51 SEK<\/strong><\/p>/);
  assert.match(page, /Buy with your gift card:<\/strong> Knitted mittens, grey · 449 SEK/);
  assert.match(page, /<form method="post" action="\/v\/gift-card-race\/vulnerable\/buy"[^>]*autocomplete="off"/);
  assert.match(page, /<input type="hidden" name="item" value="mittens">/);
  assert.match(page, /<input name="giftcard" maxlength="32" autocomplete="off"[^>]*data-1p-ignore/);
  assert.match(page, /<p class="check-result" role="status">Thank you! &lt;Order&gt;<\/p>/);
  assert.match(page, /2026-12-06 14:03<\/td><td><a href="\/v\/gift-card-race\/vulnerable\/orders\/5002">Order #5002<\/a><\/td><td class="num">−449 SEK[\s\S]*Order #5001[\s\S]*2026-11-26 10:00<\/td><td>Loaded<\/td><td class="num">\+500 SEK/);
  assert.match(giftCardPage(nav, { item: MITTENS_ITEM, card: undefined }), /You have no gift card\./);
});
