// A04 coupon-stacking: Anna's basket holds the wool blanket (1 290 SEK) and a coupon field. Vulnerable applies a coupon
// under a random key, so WELCOME-300 four times leaves 90 SEK. Naive keys it on the code as typed (bytes) while the
// lookup ignores case: the second WELCOME-300 answers "WELCOME-300 is already applied.", and welcome-300, Welcome-300,
// wELCOME-300 each take 300 SEK more: 90 SEK. Fixed keys it on the coupon's id: welcome-300 answers "This coupon is
// already applied.", one WELCOME-300 still takes 300 SEK off. In every mode an unknown code is "We don't know that
// code.", the eleventh coupon is "A basket takes at most 10 coupons.", and placing an order clears the coupons.
import { afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { a04Base, closeTraceCursors, demoFences, getPage, postForm, resetA04Shop, restoreShopUsers, shopSql, traceCursor } from "./helpers.ts";
import { COUPON_ALREADY_APPLIED, COUPON_STACKING, COUPON_STACKING_TOTALS, TOO_MANY_COUPONS, UNKNOWN_CODE } from "./a04-payloads.ts";

const ID = "coupon-stacking";
const LESSON = "A04/promotions/coupon-stacking.md";
type Mode = "vulnerable" | "naive" | "fixed";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const base = (mode: Mode) => a04Base(ID, mode);
const ANNA = { customer: "anna.berg", secret: "midsommar-pole-7" }; // secret-scan:allow
const LISTS = ["plain", "spellings", "honest"] as const;
/** An amount as the page writes it: U+202F groups thousands, U+2212 is the minus sign. */
const sekText = (n: number) => `${n < 0 ? "\u2212" : ""}${Math.abs(n).toLocaleString("en-GB").replace(/,/g, "\u202f")} SEK`;
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "(?:'|&#39;|&#x27;)");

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

/** Types one code into the basket's coupon field and presses Apply. */
const apply = (mode: Mode, cookie: string, coupon: string) => postForm(`${base(mode)}basket/coupon`, { coupon }, cookie);

/** The applications in the mode's baskets, as rows of `customer:coupon_id`. */
async function dbApplied(mode: Mode): Promise<string[]> {
  const out = (await shopSql(`SELECT CONCAT(customer, ':', coupon_id) FROM nordvik_a04.a04_basket_coupons WHERE scope = '${ID}/${mode}' ORDER BY customer`)).trim();
  return out === "" ? [] : out.split("\n");
}

/** The basket page: its applied coupon lines and its total. */
async function basket(mode: Mode, cookie: string): Promise<{ coupons: number; total: string; text: string }> {
  const page = await getPage(`${base(mode)}basket`, cookie);
  assert.equal(page.status, 200, `${mode}: the basket`);
  return {
    coupons: page.text.match(/Coupon WELCOME-300<\/td><td class="num">\u2212300 SEK<\/td>/g)?.length ?? 0,
    total: /Total <strong>([^<]*)<\/strong>/.exec(page.text)?.[1] ?? "",
    text: page.text,
  };
}

test("the lesson's fences are the brief's: per mode Anna's sign-in, then the codes, all in the Victim pane", async () => {
  const signIn = [ANNA.customer, ANNA.secret];
  const W = "WELCOME-300";
  assert.deepEqual(await demoFences(LESSON, "victim"), [
    ...signIn, W, W, W, W,
    ...signIn, W, W, "welcome-300", "Welcome-300", "wELCOME-300",
    ...signIn, W, "welcome-300",
  ]);
  for (const other of ["attacker-terminal", "victim-link", "victim-bot", "attacker-web", "victim-mail"]) assert.deepEqual(await demoFences(LESSON, other), [], other);
});

test("the basket needs a sign-in; Anna's holds the blanket, 1 290 SEK, a coupon field and Place order, in every mode", async () => {
  for (const mode of MODES) {
    const none = await getPage(`${base(mode)}basket`);
    assert.deepEqual([none.status, none.location], [303, `/v/${ID}/${mode}/login`], mode);
    const signedOut = await apply(mode, "", "WELCOME-300");
    assert.deepEqual([signedOut.status, signedOut.location], [303, `/v/${ID}/${mode}/login`], `${mode}: a signed-out coupon`);
    const page = await basket(mode, await signIn(mode));
    assert.match(page.text, /<h1>Your basket<\/h1>[\s\S]*Wool blanket, fjord blue/, mode);
    assert.match(page.text, /<input name="coupon" type="text" autocomplete="off"/, mode);
    assert.match(page.text, /<button type="submit" name="apply">Apply<\/button>/, mode);
    assert.match(page.text, /<button type="submit">Place order<\/button>/, mode);
    assert.deepEqual([page.coupons, page.total], [0, sekText(1290)], mode);
  }
  for (const mode of MODES) assert.deepEqual(await dbApplied(mode), [], mode);
});

test("the landing table: each mode's four codes, the same code or four spellings, and the honest one", async () => {
  for (const mode of MODES) {
    for (const list of LISTS) {
      await resetA04Shop();
      const cookie = await signIn(mode);
      const accepted = new Set<string>();
      for (const [i, code] of COUPON_STACKING[list].entries()) {
        const r = await apply(mode, cookie, code);
        const again = mode === "vulnerable" ? false : mode === "naive" ? accepted.has(code) : i > 0;
        if (!again) {
          assert.deepEqual([r.status, r.location], [303, `/v/${ID}/${mode}/basket`], `${mode} ${list} #${i} ${code}: applied`);
          accepted.add(code);
          continue;
        }
        assert.equal(r.status, 409, `${mode} ${list} #${i} ${code}: refused`);
        const message = COUPON_ALREADY_APPLIED[mode as "naive" | "fixed"](code);
        assert.match(r.text, new RegExp(`<p class="alert" role="alert">${escaped(message)}</p>`), `${mode} ${list} ${code}`);
      }
      const expected = COUPON_STACKING_TOTALS[mode][list];
      const page = await basket(mode, cookie);
      assert.equal(page.total, sekText(expected), `${mode} ${list}: the total`);
      assert.equal(page.coupons, (1290 - expected) / 300, `${mode} ${list}: the coupon lines`);
      assert.equal((await dbApplied(mode)).length, page.coupons, `${mode} ${list}: the database`);
    }
  }
});

test("vulnerable: the trace says each application; the fourth leaves 90 SEK", async () => {
  const cookie = await signIn("vulnerable");
  const trace = await traceCursor(ID, "shop", "vulnerable");
  for (let i = 0; i < 4; i++) assert.equal((await apply("vulnerable", cookie, "WELCOME-300")).status, 303);
  // The cursor finds the first matching event after it each time, so each application is looked for by its own text.
  for (let n = 1; n <= 4; n++) {
    const detail = `coupon: typed WELCOME-300; applied WELCOME-300, ${n} in the basket, total ${sekText(1290 - 300 * n)}`;
    const note = await trace.next((e) => e["mode"] === "vulnerable" && e["kind"] === "note" && e["detail"] === detail);
    assert.equal(note["detail"], detail);
  }
});

test("naive: an accent the lookup ignores is one more spelling (wélcome-300)", async () => {
  const cookie = await signIn("naive");
  for (const code of ["WELCOME-300", "w\u00e9lcome-300"]) assert.equal((await apply("naive", cookie, code)).status, 303, code);
  assert.equal((await basket("naive", cookie)).total, sekText(690));
});

test("every mode: an unknown code, an empty one and one over 32 characters are We don't know that code., nothing applied", async () => {
  for (const mode of MODES) {
    const cookie = await signIn(mode);
    for (const code of ["SUMMER-500", "", "WELCOME-300 ", `WELCOME-300${"x".repeat(30)}`, "' OR '1'='1"]) {
      const r = await apply(mode, cookie, code);
      assert.equal(r.status, 400, `${mode}: ${JSON.stringify(code)}`);
      assert.match(r.text, new RegExp(`<p class="alert" role="alert">${escaped(UNKNOWN_CODE)}</p>`), `${mode}: ${code}`);
    }
    assert.deepEqual(await dbApplied(mode), [], mode);
  }
});

test("the eleventh application is A basket takes at most 10 coupons. (Vulnerable, and Naive's spellings)", async () => {
  const cookie = await signIn("vulnerable");
  for (let i = 0; i < 10; i++) assert.equal((await apply("vulnerable", cookie, "WELCOME-300")).status, 303, `#${i + 1}`);
  const eleventh = await apply("vulnerable", cookie, "WELCOME-300");
  assert.equal(eleventh.status, 409);
  assert.match(eleventh.text, new RegExp(`<p class="alert" role="alert">${escaped(TOO_MANY_COUPONS)}</p>`));
  assert.equal((await dbApplied("vulnerable")).length, 10);
  assert.equal((await basket("vulnerable", cookie)).total, sekText(0), "a coupon never pays out");
  const naive = await signIn("naive");
  const spellings = ["WELCOME-300", "welcome-300", "Welcome-300", "wELCOME-300", "WElcome-300", "weLCOME-300", "WELcome-300", "welCOME-300", "WELCome-300", "welcOME-300", "WELCOme-300"];
  for (const code of spellings.slice(0, 10)) assert.equal((await apply("naive", naive, code)).status, 303, code);
  const r = await apply("naive", naive, spellings[10]!);
  assert.equal(r.status, 409);
  assert.match(r.text, new RegExp(escaped(TOO_MANY_COUPONS)));
});

test("fixed: 20 parallel welcome-300 posts leave exactly one application (the unique key, no race)", async () => {
  const cookie = await signIn("fixed");
  const answers = await Promise.all(Array.from({ length: 20 }, () => apply("fixed", cookie, "welcome-300")));
  const codes = answers.map((r) => r.status).sort();
  assert.deepEqual(codes, [303, ...Array(19).fill(409)], codes.join(","));
  assert.deepEqual(await dbApplied("fixed"), ["anna.berg:1"]);
  assert.equal((await basket("fixed", cookie)).total, sekText(990));
});

test("placing an order charges the total after the coupons and clears them; the next basket starts at 1 290 SEK", async () => {
  for (const mode of MODES) {
    const cookie = await signIn(mode);
    assert.equal((await apply(mode, cookie, "WELCOME-300")).status, 303);
    const r = await postForm(`${base(mode)}basket`, {}, cookie);
    assert.equal(r.status, 303, `${mode}: placed`);
    const id = /^orders\/(\d+)$/.exec(r.location)?.[1];
    assert.ok(id, r.location);
    const charged = (await shopSql(`SELECT charged FROM nordvik_a04.a04_orders WHERE id = ${Number(id)} AND scope = '${ID}/${mode}' AND customer = 'anna.berg' AND status = 'placed' AND payment = 'card'`)).trim();
    assert.equal(charged, "990", mode);
    const order = await getPage(`${base(mode)}orders/${id}`, cookie);
    assert.match(order.text, new RegExp(`Total <strong>${sekText(990)}</strong>`), mode);
    assert.match(order.text, new RegExp(`Coupons: ${sekText(-300)}`), mode);
    assert.deepEqual(await dbApplied(mode), [], `${mode}: cleared`);
    assert.equal((await basket(mode, cookie)).total, sekText(1290), mode);
  }
});

test("fixed: two parallel orders use one applied coupon once; the other order is charged in full", async () => {
  for (let round = 0; round < 5; round++) {
    await resetA04Shop();
    const cookie = await signIn("fixed");
    assert.equal((await apply("fixed", cookie, "WELCOME-300")).status, 303);
    const placed = await Promise.all([0, 1].map(() => postForm(`${base("fixed")}basket`, {}, cookie)));
    assert.deepEqual(placed.map((r) => r.status), [303, 303], `round ${round}`);
    const charged = (await shopSql(`SELECT charged FROM nordvik_a04.a04_orders WHERE scope = '${ID}/fixed' ORDER BY charged`)).trim().split("\n");
    assert.deepEqual(charged, ["990", "1290"], `round ${round}: the coupon counts once`);
    assert.deepEqual(await dbApplied("fixed"), [], `round ${round}: cleared`);
  }
});

test("a full order scope: Place order answers 503 and the claimed coupons are back in the basket", async () => {
  // Test-only seeding (resetA04Shop removes it): another customer's 200 orders fill coupon-stacking/fixed's scope.
  await shopSql(
    "INSERT INTO nordvik_a04.a04_orders (scope, customer, charged, status, payment) " +
      `WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200) SELECT '${ID}/fixed', 'erik.lund', 1290, 'placed', 'card' FROM n`,
  );
  const cookie = await signIn("fixed");
  assert.equal((await apply("fixed", cookie, "WELCOME-300")).status, 303);
  const r = await postForm(`${base("fixed")}basket`, {}, cookie);
  assert.equal(r.status, 503);
  assert.match(r.text, /<p class="alert" role="alert">The shop can(&#39;|&#x27;|')t take more orders right now\. Please try again later\.<\/p>/);
  assert.match(r.text, /Coupon WELCOME-300<\/td><td class="num">−300 SEK<\/td>/, "the 503 page shows the coupon");
  assert.deepEqual(await dbApplied("fixed"), ["anna.berg:1"], "the coupon is back");
  assert.equal((await shopSql(`SELECT COUNT(*) FROM nordvik_a04.a04_orders WHERE scope = '${ID}/fixed' AND customer = 'anna.berg'`)).trim(), "0");
  const page = await basket("fixed", cookie);
  assert.deepEqual([page.coupons, page.total], [1, sekText(990)]);
});

test("per-mode state: Vulnerable's coupons never show in Naive or Fixed", async () => {
  const cookie = await signIn("vulnerable");
  for (let i = 0; i < 4; i++) await apply("vulnerable", cookie, "WELCOME-300");
  for (const mode of ["naive", "fixed"] as const) {
    const page = await basket(mode, await signIn(mode));
    assert.deepEqual([page.coupons, page.total], [0, sekText(1290)], mode);
  }
});

test("Review Focus 1: Vulnerable lands, Reset, lands again", async () => {
  for (let round = 0; round < 2; round++) {
    if (round === 1) await resetA04Shop();
    const cookie = await signIn("vulnerable");
    assert.deepEqual(await dbApplied("vulnerable"), [], `round ${round}: an empty basket`);
    for (const code of COUPON_STACKING.plain) assert.equal((await apply("vulnerable", cookie, code)).status, 303, `round ${round}`);
    const page = await basket("vulnerable", cookie);
    assert.deepEqual([page.coupons, page.total], [4, sekText(90)], `round ${round}`);
  }
});
