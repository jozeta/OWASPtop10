// A04 client-trusted-price: the shop's checkout posts the blanket's item, qty, price and total as hidden fields.
// Vulnerable charges the posted price, so Anna's curl with `price=1` places an order charged 1 SEK. Naive prices the
// line from the catalogue but charges the posted total: the plain `price=1` order is a 400 "Your basket changed", and
// with `price=1290&total=1` it is charged 1 SEK. Fixed charges the catalogue's price times the quantity and ignores
// both: every order is charged 1 290 SEK, and the page's own form still places one. Anything outside the plumbing's
// bounds is "Your basket changed" in every mode. Order numbers come from one AUTO_INCREMENT: no test expects one (P14).
import { afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { a04Base, closeTraceCursors, demoFences, getPage, inAttacker, postForm, resetA04Shop, restoreShopUsers, traceCursor } from "./helpers.ts";
import { BASKET_CHANGED, CLIENT_TRUSTED_PRICE, CLIENT_TRUSTED_PRICE_CHARGES, CLIENT_TRUSTED_PRICE_OUT_OF_BOUNDS } from "./a04-payloads.ts";

const ID = "client-trusted-price";
const LESSON = "A04/price-integrity/client-trusted-price.md";
type Mode = "vulnerable" | "naive" | "fixed";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const base = (mode: Mode) => a04Base(ID, mode);
const ANNA = { customer: "anna.berg", secret: "midsommar-pole-7" }; // secret-scan:allow
const signInFence = (mode: Mode) => `curl -s -o /dev/null -c ~/${mode}.jar -d 'customer=anna.berg&secret=midsommar-pole-7' http://10.68.0.11:3000/v/${ID}/${mode}/login`; // secret-scan:allow
const checkoutFence = (mode: Mode, body: string) =>
  `curl -s -o /dev/null -w '%{http_code} %{redirect_url}\\n' -b ~/${mode}.jar -d '${body}' http://10.68.0.11:3000/v/${ID}/${mode}/checkout`;
const placed = (mode: Mode) => new RegExp(`^303 http://10\\.68\\.0\\.11:3000/v/${ID}/${mode}/orders/(\\d+)$`);
const sekText = (n: number) => `${n.toLocaleString("en-GB").replace(/,/g, "\u202f")} SEK`;

before(restoreShopUsers);
beforeEach(resetA04Shop);
afterEach(closeTraceCursors);

/** The attacker's lines; fails the test on a non-zero exit. */
async function attacker(...lines: string[]): Promise<string> {
  const r = await inAttacker(lines, 10_000);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout.trim();
}

/** Anna's browser session in the mode; the sign-in lands on the checkout. */
async function signIn(mode: Mode): Promise<string> {
  const r = await postForm(`${base(mode)}login`, ANNA);
  assert.equal(r.status, 303, `${mode}: sign-in`);
  assert.equal(r.location, "checkout", `${mode}: the sign-in lands on the checkout`);
  return r.setCookies.map((c) => c.split(";")[0]!).join("; ");
}

/** Anna's Orders page in the mode: each row's number, items and charged total, newest first. */
async function orders(mode: Mode, cookie: string): Promise<Array<{ id: number; items: string; charged: string }>> {
  const page = await getPage(`${base(mode)}orders`, cookie);
  assert.equal(page.status, 200, `${mode}: Orders`);
  const rows = [...page.text.matchAll(/<tr><td class="nowrap"><a href="[^"]+">#(\d+)<\/a><\/td><td class="cell-clip">([^<]*)<\/td>[\s\S]*?<td class="num">([^<]+)<\/td><\/tr>/g)];
  return rows.map((m) => ({ id: Number(m[1]), items: m[2]!, charged: m[3]! }));
}

/** Runs the mode's sign-in fence and then the checkout fence with `body`, as the lesson does; the curl's line. */
async function lessonCheckout(mode: Mode, body: string): Promise<string> {
  return attacker(signInFence(mode), checkoutFence(mode, body));
}

/** The hidden fields of the mode's checkout page, as the page renders them. */
function hiddenFields(page: string): Record<string, string> {
  return Object.fromEntries([...page.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)">/g)].map((m) => [m[1]!, m[2]!]));
}

test("the lesson's fences are the brief's: per mode a sign-in, the checkout curls (Naive's plain one and its total), Orders", async () => {
  const { plain, withTotal } = CLIENT_TRUSTED_PRICE;
  assert.deepEqual(await demoFences(LESSON), [
    signInFence("vulnerable"),
    checkoutFence("vulnerable", plain),
    signInFence("naive"),
    checkoutFence("naive", plain),
    checkoutFence("naive", withTotal),
    signInFence("fixed"),
    checkoutFence("fixed", withTotal),
  ]);
  assert.deepEqual(await demoFences(LESSON, "victim"), Array(3).fill([ANNA.customer, ANNA.secret]).flat());
  assert.deepEqual(await demoFences(LESSON, "victim-link"), Array(3).fill("orders"));
});

test("the checkout needs a sign-in; Anna's shows the blanket at 1 290 SEK with the hidden item, qty, price and total in every mode", async () => {
  for (const mode of MODES) {
    const none = await getPage(`${base(mode)}checkout`);
    assert.deepEqual([none.status, none.location], [303, `/v/${ID}/${mode}/login`], mode);
    const page = await getPage(`${base(mode)}checkout`, await signIn(mode));
    assert.equal(page.status, 200, mode);
    assert.match(page.text, /<h1>Checkout<\/h1>/, mode);
    assert.match(page.text, /Wool blanket, fjord blue/, mode);
    assert.match(page.text, /Total <strong>1\s290 SEK<\/strong>/, mode);
    assert.match(page.text, /<button type="submit">Place order<\/button>/, mode);
    assert.deepEqual(hiddenFields(page.text), { item: "wool-blanket", qty: "1", price: "1290", total: "1290" }, mode);
    const signedOut = await postForm(`${base(mode)}checkout`, { item: "wool-blanket", qty: "1", price: "1" });
    assert.deepEqual([signedOut.status, signedOut.location], [303, `/v/${ID}/${mode}/login`], `${mode}: a signed-out order`);
  }
});

test("the landing table: each mode's curls, as the lesson runs them, and the charged column on Anna's Orders", async () => {
  for (const mode of MODES) {
    const cookie = await signIn(mode);
    for (const body of ["plain", "withTotal"] as const) {
      const before = await orders(mode, cookie);
      const line = await lessonCheckout(mode, CLIENT_TRUSTED_PRICE[body]);
      const charged = CLIENT_TRUSTED_PRICE_CHARGES[mode][body];
      if (charged === null) {
        assert.equal(line, "400", `${mode} ${body}: refused`);
        assert.deepEqual(await orders(mode, cookie), before, `${mode} ${body}: no order`);
        continue;
      }
      const m = placed(mode).exec(line);
      assert.ok(m, `${mode} ${body}: 303 to the new order, got ${line}`);
      const [newest] = await orders(mode, cookie);
      assert.deepEqual(newest, { id: Number(m[1]), items: "Wool blanket, fjord blue × 1", charged: sekText(charged) }, `${mode} ${body}`);
      const order = await getPage(`${base(mode)}orders/${m[1]}`, cookie);
      assert.equal(order.status, 200);
      assert.match(order.text, new RegExp(`Total <strong>${sekText(charged)}</strong>`), `${mode} ${body}: the order page`);
    }
  }
});

test("naive: the plain price=1 order answers the checkout page with Your basket changed, a 400", async () => {
  const cookie = await signIn("naive");
  const r = await postForm(`${base("naive")}checkout`, Object.fromEntries(new URLSearchParams(CLIENT_TRUSTED_PRICE.plain)), cookie);
  assert.equal(r.status, 400);
  assert.match(r.text, new RegExp(`<p class="alert" role="alert">${BASKET_CHANGED.replace(/\./g, "\\.")}</p>`));
  assert.match(r.text, /<h1>Checkout<\/h1>/);
});

test("vulnerable: an order without a price is a changed basket, and the trace shows the posted price", async () => {
  const cookie = await signIn("vulnerable");
  const r = await postForm(`${base("vulnerable")}checkout`, { item: "wool-blanket", qty: "1", total: "1" }, cookie);
  assert.equal(r.status, 400);
  assert.match(r.text, new RegExp(BASKET_CHANGED.replace(/\./g, "\\.")));
  const trace = await traceCursor(ID, "shop", "vulnerable");
  const line = await attacker(signInFence("vulnerable"), checkoutFence("vulnerable", CLIENT_TRUSTED_PRICE.plain));
  const id = placed("vulnerable").exec(line)?.[1];
  assert.ok(id, line);
  const note = await trace.next((e) => e["mode"] === "vulnerable" && e["kind"] === "note");
  assert.equal(note["detail"], `checkout: posted qty=1, price=1, no total; order #${id} charged 1 SEK`);
});

test("every mode: the page's own form (its hidden fields as rendered) charges 1 290 SEK", async () => {
  for (const mode of MODES) {
    const cookie = await signIn(mode);
    const page = await getPage(`${base(mode)}checkout`, cookie);
    const r = await postForm(`${base(mode)}checkout`, hiddenFields(page.text), cookie);
    assert.equal(r.status, 303, `${mode}: the honest order`);
    const id = /^orders\/(\d+)$/.exec(r.location)?.[1];
    assert.ok(id, `${mode}: ${r.location}`);
    const [newest] = await orders(mode, cookie);
    assert.deepEqual(newest, { id: Number(id), items: "Wool blanket, fjord blue × 1", charged: sekText(1290) }, mode);
  }
});

test("every mode: qty=11, price=-1, price=1e3 and a 2 000 001 total answer Your basket changed, and nothing is ordered", async () => {
  for (const mode of MODES) {
    const cookie = await signIn(mode);
    for (const body of CLIENT_TRUSTED_PRICE_OUT_OF_BOUNDS) {
      const r = await postForm(`${base(mode)}checkout`, Object.fromEntries(new URLSearchParams(body)), cookie);
      assert.equal(r.status, 400, `${mode}: ${body}`);
      assert.match(r.text, new RegExp(BASKET_CHANGED.replace(/\./g, "\\.")), `${mode}: ${body}`);
    }
    assert.deepEqual(await orders(mode, cookie), [], `${mode}: no orders`);
  }
});

test("Review Focus 1: Vulnerable lands, Reset, lands again", async () => {
  for (let round = 0; round < 2; round++) {
    if (round === 1) await resetA04Shop();
    const cookie = await signIn("vulnerable");
    assert.deepEqual(await orders("vulnerable", cookie), [], `round ${round}: no orders yet`);
    const line = await lessonCheckout("vulnerable", CLIENT_TRUSTED_PRICE.plain);
    const id = placed("vulnerable").exec(line)?.[1];
    assert.ok(id, `round ${round}: ${line}`);
    assert.deepEqual(await orders("vulnerable", cookie), [{ id: Number(id), items: "Wool blanket, fjord blue × 1", charged: sekText(1) }], `round ${round}`);
  }
});
