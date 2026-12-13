// A10:2025 transfer-without-rollback: Anna's Store credit page (500 SEK of store credit, gift card GC-3012-4471 at 0)
// and its form "Move to your gift card". A move credits the card, then debits the store credit (a CHECK refuses below
// zero; the message's column holds 40 characters). Vulnerable has no transaction and no catch: 5 000 SEK fails the
// debit and the card keeps it. Naive undoes the credit for the CHECK only: 500 SEK with a long message keeps 500 SEK on
// the card. Fixed runs both writes in one transaction and rolls back on any error. An honest 200 SEK moves in every
// mode (Review Focus 2); bad input writes nothing (Review Focus 3).
import { afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Mode } from "../../packages/trace/src/types.ts";
import { ORIGINS, closeTraceCursors, compose, demoFences, getPage, postForm, resetTransferShop, restoreShopUsers, shopBase, shopSql, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

const ID = "transfer-without-rollback";
const LESSON = "A10-2025/error-cleanup/transfer-without-rollback.md";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const ANNA = { customer: "anna.berg", secret: "midsommar-pole-7" }; // secret-scan:allow
const MEMO = "Happy birthday Maja, from all of us at the office!";
const CARD = "GC-3012-4471";

before(restoreShopUsers);
beforeEach(resetTransferShop);
afterEach(closeTraceCursors);

/** Anna's session in the mode; the sign-in lands on the Store credit page. */
async function signIn(mode: Mode): Promise<string> {
  const r = await postForm(`${shopBase(ID, mode)}/login`, ANNA);
  assert.equal(r.status, 303, `${mode}: sign-in`);
  assert.equal(r.location, "credit", `${mode}: the sign-in lands on Store credit`);
  return r.setCookies.map((c) => c.split(";")[0]!).join("; ");
}

/** Posts the move form (a raw body, so a field can be repeated) and returns the answer. */
async function move(mode: Mode, cookie: string, body: string): Promise<PageResult> {
  const res = await fetch(`${shopBase(ID, mode)}/credit/move`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  return { status: res.status, text: await res.text(), location: res.headers.get("location") ?? "", setCookies: res.headers.getSetCookie() };
}

const form = (fields: Record<string, string>) => new URLSearchParams(fields).toString();

/** The move answers 303 back to the mode's Store credit page with `query`. */
function landsOn(r: PageResult, mode: Mode, query: string): void {
  assert.equal(r.status, 303, `${mode}: ${query}`);
  assert.equal(r.location, `/v/${ID}/${mode}/credit?${query}`);
}

/** Every mode's balances in the database: `<credit>/<card>/<memo>`. */
async function db(): Promise<Record<Mode, string>> {
  const out: Partial<Record<Mode, string>> = {};
  for (const mode of MODES) {
    const credit = (await shopSql(`SELECT CONCAT(balance, '/', memo) FROM nordvik_2025.store_credit WHERE scope = '${ID}/${mode}' AND customer = 'anna.berg'`)).trim();
    const card = (await shopSql(`SELECT balance FROM nordvik_2025.giftcards WHERE scope = '${ID}/${mode}' AND code = '${CARD}'`)).trim();
    const [balance, memo] = credit.split("/");
    out[mode] = `${balance}/${card}/${memo ?? ""}`;
  }
  return out as Record<Mode, string>;
}

const SEED = "500/0/";

/** The Store credit page the redirect names: its alert or notice, and both balances as the page writes them. */
async function creditPage(mode: Mode, cookie: string, query = "") {
  const page = await getPage(`${shopBase(ID, mode)}/credit${query ? `?${query}` : ""}`, cookie);
  assert.equal(page.status, 200, `${mode}: the Store credit page`);
  const credit = /<span class="stat-label">Store credit<\/span><span class="stat-value">([^<]+)<\/span>/.exec(page.text)?.[1];
  const card = new RegExp(`<span class="stat-label">Gift card ${CARD}</span><span class="stat-value">([^<]+)</span>`).exec(page.text)?.[1];
  const alert = /<p class="alert" role="alert">([^<]+)<\/p>/.exec(page.text)?.[1];
  const notice = /<p class="check-result" role="status">([^<]+)<\/p>/.exec(page.text)?.[1];
  return { text: page.text, credit, card, alert, notice };
}

test("the lesson's Victim fences are the ones this test posts", async () => {
  assert.deepEqual(await demoFences(LESSON, "victim"), [
    "anna.berg", "midsommar-pole-7", "5000",
    "anna.berg", "midsommar-pole-7", "5000", "500", MEMO,
    "anna.berg", "midsommar-pole-7", "5000", "500", MEMO,
  ]);
});

test("the seed: in every mode 500 SEK of store credit and the gift card at 0 SEK, on the shop's own page", async () => {
  assert.deepEqual(await db(), { vulnerable: SEED, naive: SEED, fixed: SEED });
  for (const mode of MODES) {
    const p = await creditPage(mode, await signIn(mode));
    assert.equal(p.credit, "500 SEK", mode);
    assert.equal(p.card, "0 SEK", mode);
    assert.match(p.text, /<h1>Store credit<\/h1>/);
    assert.match(p.text, /<input name="amount" inputmode="numeric" autocomplete="off"[^>]* required>/);
    assert.match(p.text, /<input name="memo" autocomplete="off"[^>]*>/);
    assert.doesNotMatch(p.text, /maxlength/);
    assert.match(p.text, /<script src="\/static\/frame\.js" defer><\/script>/);
  }
});

test("vulnerable: 5 000 SEK fails the debit, the page says something went wrong, and the card keeps 5 000 SEK", async () => {
  const cookie = await signIn("vulnerable");
  const cursor = await traceCursor(ID, "shop", "vulnerable");
  const r = await move("vulnerable", cookie, form({ amount: "5000", memo: "" }));
  landsOn(r, "vulnerable", "failed=1");
  assert.deepEqual(await db(), { vulnerable: "500/5000/", naive: SEED, fixed: SEED });
  const p = await creditPage("vulnerable", cookie, "failed=1");
  assert.equal(p.alert, "Something went wrong. Please try again.");
  // The shop writes thousands with a narrow no-break space (U+202F), as the lesson's highlight does.
  assert.equal(p.card, "5\u202f000 SEK", "the landing page shows 5 000 SEK as the card's balance");
  assert.equal(p.credit, "500 SEK");
  const card = await cursor.next((e) => String(e["detail"]).startsWith("UPDATE nordvik_2025.giftcards SET balance = balance + ?"));
  assert.equal(card["kind"], "sql");
  assert.match(String(card["detail"]), / → ok$/);
  const debit = await cursor.next((e) => String(e["detail"]).startsWith("UPDATE nordvik_2025.store_credit"));
  assert.match(String(debit["detail"]), / → ER_CHECK_CONSTRAINT_VIOLATED$/);
});

test("vulnerable: the attack lands, Reset, it lands again", async () => {
  for (let run = 0; run < 2; run++) {
    const cookie = await signIn("vulnerable");
    landsOn(await move("vulnerable", cookie, form({ amount: "5000" })), "vulnerable", "failed=1");
    assert.equal((await db()).vulnerable, "500/5000/", `run ${run + 1}`);
    await resetTransferShop();
    assert.equal((await db()).vulnerable, SEED, `run ${run + 1}: reset`);
  }
});

test("naive: 5 000 SEK is refused and undone; 500 SEK with the long message fails and the card keeps 500 SEK", async () => {
  const cookie = await signIn("naive");
  landsOn(await move("naive", cookie, form({ amount: "5000", memo: "" })), "naive", "refused=not-enough");
  assert.deepEqual(await db(), { vulnerable: SEED, naive: SEED, fixed: SEED });
  const refused = await creditPage("naive", cookie, "refused=not-enough");
  assert.equal(refused.alert, "You don&#39;t have enough store credit.");
  assert.equal(refused.card, "0 SEK");

  landsOn(await move("naive", cookie, form({ amount: "500", memo: MEMO })), "naive", "failed=1");
  assert.deepEqual(await db(), { vulnerable: SEED, naive: "500/500/", fixed: SEED });
  const p = await creditPage("naive", cookie, "failed=1");
  assert.equal(p.alert, "Something went wrong. Please try again.");
  assert.equal(p.card, "500 SEK");
  assert.equal(p.credit, "500 SEK");
});

test("fixed: both attacks are refused with nothing moved, and the shop's log names the error", async () => {
  const since = new Date(Date.now() - 1000).toISOString();
  const cookie = await signIn("fixed");
  const cursor = await traceCursor(ID, "shop", "fixed");
  landsOn(await move("fixed", cookie, form({ amount: "5000", memo: "" })), "fixed", "refused=nothing-moved");
  landsOn(await move("fixed", cookie, form({ amount: "500", memo: MEMO })), "fixed", "refused=nothing-moved");
  assert.deepEqual(await db(), { vulnerable: SEED, naive: SEED, fixed: SEED });
  const p = await creditPage("fixed", cookie, "refused=nothing-moved");
  assert.equal(p.alert, "The transfer didn&#39;t go through. Nothing was moved.");
  assert.equal(p.card, "0 SEK");
  assert.equal(p.credit, "500 SEK");
  await cursor.next((e) => e["detail"] === "START TRANSACTION → ok");
  await cursor.next((e) => e["detail"] === "ROLLBACK → ok");
  const logs = await compose("logs", "shop", "--since", since);
  assert.match(logs.stdout + logs.stderr, /credit: transfer rolled back \(ER_CHECK_CONSTRAINT_VIOLATED\)/);
  assert.match(logs.stdout + logs.stderr, /credit: transfer rolled back \(ER_DATA_TOO_LONG\)/);
});

test("every mode: an honest 200 SEK with a short message moves 200 SEK (Review Focus 2)", async () => {
  for (const mode of MODES) {
    const cookie = await signIn(mode);
    landsOn(await move(mode, cookie, form({ amount: "200", memo: "Thanks" })), mode, "moved=200");
    assert.equal((await db())[mode], "300/200/Thanks", mode);
    const p = await creditPage(mode, cookie, "moved=200");
    assert.equal(p.notice, "Moved 200 SEK to your gift card.");
    assert.equal(p.credit, "300 SEK");
    assert.equal(p.card, "200 SEK");
    assert.match(p.text, /Last move: Thanks/);
  }
});

test("every mode: bad input is refused with the bound's message and writes nothing (Review Focus 3)", async () => {
  const cases: Array<[string, "amount" | "memo"]> = [
    [form({ amount: "0" }), "amount"],
    [form({ amount: "-5" }), "amount"],
    [form({ amount: "1e3" }), "amount"],
    [form({ amount: "10001" }), "amount"],
    [form({ amount: "abc" }), "amount"],
    [form({ amount: "" }), "amount"],
    ["amount=5&amount=5", "amount"],
    [form({ amount: "200", memo: "m".repeat(201) }), "memo"],
  ];
  for (const mode of MODES) {
    const cookie = await signIn(mode);
    for (const [body, field] of cases) landsOn(await move(mode, cookie, body), mode, `invalid=${field}`);
    assert.deepEqual(await db(), { vulnerable: SEED, naive: SEED, fixed: SEED }, mode);
    assert.equal((await creditPage(mode, cookie, "invalid=amount")).alert, "Enter an amount from 1 to 10 000 SEK.");
    assert.equal((await creditPage(mode, cookie, "invalid=memo")).alert, "Keep the message under 200 characters.");
  }
});

test("signed out: the page and the move send the visitor to sign in, and nothing is written", async () => {
  for (const mode of MODES) {
    const page = await getPage(`${shopBase(ID, mode)}/credit`);
    assert.equal(page.status, 303);
    assert.equal(page.location, `/v/${ID}/${mode}/login`);
    const r = await move(mode, "", form({ amount: "5000" }));
    assert.equal(r.status, 303);
    assert.equal(r.location, `/v/${ID}/${mode}/login`);
  }
  assert.deepEqual(await db(), { vulnerable: SEED, naive: SEED, fixed: SEED });
});

test("a customer with no store credit sees so, and her move writes nothing", async () => {
  const res = await postForm(`${shopBase(ID, "vulnerable")}/login`, { customer: "erik.lund", secret: "lingonberry-2021" }); // secret-scan:allow
  assert.equal(res.status, 303);
  const cookie = res.setCookies.map((c) => c.split(";")[0]!).join("; ");
  const p = await getPage(`${ORIGINS.shop}/v/${ID}/vulnerable/credit`, cookie);
  assert.match(p.text, /You have no store credit\./);
  const r = await move("vulnerable", cookie, form({ amount: "5000" }));
  assert.equal(r.location, `/v/${ID}/vulnerable/credit`);
  assert.deepEqual(await db(), { vulnerable: SEED, naive: SEED, fixed: SEED });
});
