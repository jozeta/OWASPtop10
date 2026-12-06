// A04 points-after-refund: Anna's Club page (4 120 points, Silver, no store credit) sells the wool blanket with her saved
// card, 1 290 SEK and +1 290 Club points (A02's ledger, scope points-after-refund/<mode>); each order's page has a return
// form, "Refund to my card" or "Refund as store credit". Vulnerable's refund leaves the points (5 410 after a refund);
// Naive takes them back for a refund to the card only, so store credit keeps them; Fixed takes them back for every
// refund. A refund happens once per order (one conditional UPDATE), also for two at the same moment.
import { afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { a04Base, clubShell, closeTraceCursors, demoFences, getPage, postForm, resetA04Shop, restoreShopUsers, shopSql, traceCursor } from "./helpers.ts";
import { ALREADY_REFUNDED, CLUB_BASE_POINTS, NO_REASON, POINTS_AFTER_REFUND, POINTS_AFTER_REFUND_LANDINGS, QTY_RANGE } from "./a04-payloads.ts";

const ID = "points-after-refund";
const LESSON = "A04/loyalty/points-after-refund.md";
type Mode = "vulnerable" | "naive" | "fixed";
type To = "card" | "credit";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const base = (mode: Mode) => a04Base(ID, mode);
const ANNA = { customer: "anna.berg", secret: "midsommar-pole-7" }; // secret-scan:allow
const ERIK = { customer: "erik.lund", secret: "lingonberry-2021" }; // secret-scan:allow
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "(?:'|&#39;|&#x27;)");
const alert = (message: string) => new RegExp(`<p class="alert" role="alert">${escaped(message)}</p>`);
/** A number as the page groups it (U+202F between thousands). */
const grouped = (n: number) => String(n).replace(/(\d)(\d{3})$/, "$1\\s$2");

before(restoreShopUsers);
beforeEach(resetA04Shop);
afterEach(closeTraceCursors);

/** A customer's browser session in the mode; the sign-in lands on the Club. */
async function signIn(mode: Mode, who: { customer: string; secret: string } = ANNA): Promise<string> {
  const r = await postForm(`${base(mode)}login`, who);
  assert.equal(r.status, 303, `${mode}: sign-in`);
  assert.equal(r.location, "club", `${mode}: the sign-in lands on the Club`);
  return r.setCookies.map((c) => c.split(";")[0]!).join("; ");
}

/** The Club page as Anna sees it: points, tier, store credit and the notice, if any. */
async function clubOf(mode: Mode, cookie: string) {
  const page = await getPage(`${base(mode)}club`, cookie);
  assert.equal(page.status, 200, `${mode}: the Club page`);
  const stat = (label: string) => new RegExp(`<span class="stat-label">${label}</span><span class="stat-value">([^<]*)</span>`).exec(page.text)?.[1] ?? "";
  const notice = /<p class="check-result" role="status">([^<]*)<\/p>/.exec(page.text)?.[1];
  return { points: Number(stat("Club points").replace(/\D/g, "")), tier: stat("Tier"), credit: stat("Store credit"), notice, text: page.text };
}

/** Buys `qty` blankets on the Club page; returns the order's number from the 303. */
async function buy(mode: Mode, cookie: string, qty: string = POINTS_AFTER_REFUND.qty): Promise<number> {
  const r = await postForm(`${base(mode)}club/buy`, { qty }, cookie);
  assert.equal(r.status, 303, `${mode}: Buy now`);
  const id = Number(new RegExp(`^/v/${ID}/${mode}/orders/(\\d+)$`).exec(r.location ?? "")?.[1]);
  assert.ok(id > 0, `${mode}: lands on the order's page (${r.location})`);
  return id;
}

const refund = (mode: Mode, cookie: string, id: number, to: To, reason: string = POINTS_AFTER_REFUND.reason) =>
  postForm(`${base(mode)}orders/${id}/refund`, { reason, [to]: to }, cookie);

/** The mode's ledger documents for Anna, oldest first, as signed point counts. */
async function grants(scope: string, member = "anna.berg"): Promise<number[]> {
  const r = await clubShell(`JSON.stringify(db.points_grants.find({ scope: ${JSON.stringify(scope)}, member: ${JSON.stringify(member)} }).sort({ at: 1, _id: 1 }).toArray().map((g) => g.points))`);
  assert.equal(r.code, 0, r.stderr);
  return JSON.parse(r.stdout.trim()) as number[];
}

/** The mode's orders as `id:status:charged:points`. */
async function dbOrders(mode: Mode): Promise<string[]> {
  const out = (await shopSql(`SELECT CONCAT(id, ':', status, ':', charged, ':', points) FROM nordvik_a04.a04_orders WHERE scope = '${ID}/${mode}' ORDER BY id`)).trim();
  return out === "" ? [] : out.split("\n");
}

/** The mode's store credit rows as `customer:amount`. */
async function dbCredit(mode: Mode): Promise<string[]> {
  const out = (await shopSql(`SELECT CONCAT(customer, ':', amount) FROM nordvik_a04.a04_store_credit WHERE scope = '${ID}/${mode}' ORDER BY customer`)).trim();
  return out === "" ? [] : out.split("\n");
}

test("the lesson's fences are the brief's: per mode Anna's sign-in, a blanket and Changed my mind (Naive twice)", async () => {
  const signIn = [ANNA.customer, ANNA.secret];
  const round = [POINTS_AFTER_REFUND.qty, POINTS_AFTER_REFUND.reason];
  assert.deepEqual(await demoFences(LESSON, "victim"), [...signIn, ...round, ...signIn, ...round, ...round, ...signIn, ...round]);
  for (const other of ["attacker-terminal", "victim-link", "victim-bot", "attacker-web", "victim-mail"]) assert.deepEqual(await demoFences(LESSON, other), [], other);
});

test("every page needs a sign-in; the Club shows 4 120 points, Silver, no store credit and the Members' pick", async () => {
  for (const mode of MODES) {
    for (const path of ["club", "orders"]) {
      const r = await getPage(`${base(mode)}${path}`);
      assert.deepEqual([r.status, r.location], [303, `/v/${ID}/${mode}/login`], `${mode} ${path}`);
    }
    for (const path of ["club/buy", "orders/5001/refund"]) {
      const r = await postForm(`${base(mode)}${path}`, { qty: "1", reason: "x", card: "card" });
      assert.deepEqual([r.status, r.location], [303, `/v/${ID}/${mode}/login`], `${mode} ${path}`);
    }
    const club = await clubOf(mode, await signIn(mode));
    assert.deepEqual([club.points, club.tier, club.notice], [CLUB_BASE_POINTS, "Silver", undefined], mode);
    assert.match(club.credit, /^0 SEK$/, mode);
    assert.match(club.text, /Members(&#39;|&#x27;|')? pick[\s\S]*Wool blanket, fjord blue[\s\S]*<button type="submit">Buy now<\/button>/, mode);
  }
});

test("the landing table: one blanket, then its refund to each button, in each mode: the Club page, the ledger, the order and the store credit", async () => {
  for (const mode of MODES) {
    for (const to of ["card", "credit"] as const) {
      await resetA04Shop();
      const cookie = await signIn(mode);
      const id = await buy(mode, cookie);
      const order = await getPage(`${base(mode)}orders/${id}`, cookie);
      assert.match(order.text, /\+1\s290 Club points/, `${mode} ${to}: the order's page`);
      assert.match(order.text, /<button type="submit" name="card" value="card">Refund to my card<\/button>/, `${mode} ${to}`);
      assert.equal((await clubOf(mode, cookie)).points, 5410, `${mode} ${to}: the purchase's points`);
      const r = await refund(mode, cookie, id, to);
      assert.deepEqual([r.status, r.location], [303, `/v/${ID}/${mode}/club`], `${mode} ${to}: the refund`);
      const expected = POINTS_AFTER_REFUND_LANDINGS[mode][to];
      const club = await clubOf(mode, cookie);
      const where = to === "card" ? "to your card" : "as store credit";
      assert.equal(club.points, expected.points, `${mode} ${to}: points`);
      assert.equal(club.tier, "Silver", `${mode} ${to}`);
      assert.match(club.credit, new RegExp(`^${grouped(expected.credit)} SEK$`), `${mode} ${to}: store credit`);
      assert.match(club.notice ?? "", new RegExp(`^Refunded 1\\s290 SEK ${where}\\.${expected.takenBack ? " 1\\s290 Club points were taken back\\." : ""}$`), `${mode} ${to}: the notice`);
      assert.equal((await clubOf(mode, cookie)).notice, undefined, `${mode} ${to}: the notice shows once`);
      assert.deepEqual(await grants(`${ID}/${mode}`), expected.takenBack ? [1290, -1290] : [1290], `${mode} ${to}: the ledger`);
      assert.deepEqual(await dbOrders(mode), [`${id}:refunded:1290:1290`], `${mode} ${to}: the order`);
      assert.deepEqual(await dbCredit(mode), expected.credit ? [`anna.berg:${expected.credit}`] : [], `${mode} ${to}: the store credit table`);
      const orders = await getPage(`${base(mode)}orders`, cookie);
      assert.match(orders.text, new RegExp(`#${id}</a>[\\s\\S]*?Refunded`), `${mode} ${to}: Orders`);
      const after = await getPage(`${base(mode)}orders/${id}`, cookie);
      assert.doesNotMatch(after.text, /Refund to my card/, `${mode} ${to}: no return form on a refunded order`);
    }
  }
});

test("naive: the lesson's walk, card then store credit, ends on 5 410 points and 1 290 SEK of credit", async () => {
  const cookie = await signIn("naive");
  assert.equal((await refund("naive", cookie, await buy("naive", cookie), "card")).status, 303);
  assert.equal((await clubOf("naive", cookie)).points, CLUB_BASE_POINTS);
  assert.equal((await refund("naive", cookie, await buy("naive", cookie), "credit")).status, 303);
  const club = await clubOf("naive", cookie);
  assert.equal(club.points, 5410);
  assert.match(club.credit, /^1\s290 SEK$/);
  assert.deepEqual(await grants(`${ID}/naive`), [1290, -1290, 1290]);
});

test("vulnerable: the trace says no points were taken back", async () => {
  const cookie = await signIn("vulnerable");
  const id = await buy("vulnerable", cookie);
  const trace = await traceCursor(ID, "shop", "vulnerable");
  assert.equal((await refund("vulnerable", cookie, id, "card")).status, 303);
  const note = await trace.next((e) => e["mode"] === "vulnerable" && e["kind"] === "note" && String(e["detail"]).startsWith("refund:"));
  assert.match(String(note["detail"]), new RegExp(`^refund: order #${id}, 1\\s290 SEK to your card; Club points taken back: none; points now 5\\s410$`));
});

test("refunding an order twice, also two refunds at the same moment, refunds and revokes once in every mode", async () => {
  for (const mode of MODES) {
    for (const to of ["card", "credit"] as const) {
      await resetA04Shop();
      const cookie = await signIn(mode);
      const id = await buy(mode, cookie);
      const both = await Promise.all([0, 1].map(() => refund(mode, cookie, id, to)));
      assert.deepEqual(both.map((r) => r.status).sort(), [303, 409], `${mode} ${to}: one refund wins`);
      assert.match(both.find((r) => r.status === 409)!.text, alert(ALREADY_REFUNDED), `${mode} ${to}`);
      const again = await refund(mode, cookie, id, to);
      assert.equal(again.status, 409, `${mode} ${to}: a third`);
      const expected = POINTS_AFTER_REFUND_LANDINGS[mode][to];
      assert.deepEqual(await grants(`${ID}/${mode}`), expected.takenBack ? [1290, -1290] : [1290], `${mode} ${to}: one revocation at most`);
      assert.deepEqual(await dbCredit(mode), expected.credit ? [`anna.berg:${expected.credit}`] : [], `${mode} ${to}: credit once`);
      assert.equal((await clubOf(mode, cookie)).points, expected.points, `${mode} ${to}`);
    }
  }
});

test("another customer's order, another mode's, or an unknown one is the shop's 404, and nothing is refunded", async () => {
  const anna = await signIn("fixed");
  const id = await buy("fixed", anna);
  const erik = await signIn("fixed", ERIK);
  for (const r of [await getPage(`${base("fixed")}orders/${id}`, erik), await refund("fixed", erik, id, "credit")]) assert.equal(r.status, 404, "Erik");
  const naive = await signIn("naive");
  assert.equal((await refund("naive", naive, id, "credit")).status, 404, "another mode");
  for (const bad of ["0", "abc", "99999999"]) assert.equal((await postForm(`${base("fixed")}orders/${bad}/refund`, { reason: "x", card: "card" }, anna)).status, 404, bad);
  assert.deepEqual(await dbOrders("fixed"), [`${id}:placed:1290:1290`]);
  assert.deepEqual(await grants(`${ID}/fixed`), [1290]);
  assert.deepEqual(await grants(`${ID}/fixed`, "erik.lund"), []);
});

test("a quantity outside 1 to 10, or a return without a reason or a button, is refused and changes nothing", async () => {
  const cookie = await signIn("fixed");
  for (const qty of ["0", "11", "-1", "abc", ""]) {
    const r = await postForm(`${base("fixed")}club/buy`, { qty }, cookie);
    assert.equal(r.status, 400, qty);
    assert.match(r.text, alert(QTY_RANGE), qty);
  }
  assert.deepEqual(await dbOrders("fixed"), []);
  const id = await buy("fixed", cookie, "2");
  assert.deepEqual(await grants(`${ID}/fixed`), [2580], "two blankets, 2 580 points");
  const bodies: Array<Record<string, string>> = [{ reason: "", card: "card" }, { reason: "x" }, { reason: "x", card: "card", credit: "credit" }];
  for (const body of bodies) {
    const r = await postForm(`${base("fixed")}orders/${id}/refund`, body, cookie);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(r.text, alert(NO_REASON), JSON.stringify(body));
  }
  assert.deepEqual(await dbOrders("fixed"), [`${id}:placed:2580:2580`]);
});

test("the honest customer in Fixed: a refund to the card returns the money and takes the points back", async () => {
  const cookie = await signIn("fixed");
  const id = await buy("fixed", cookie);
  assert.equal((await refund("fixed", cookie, id, "card")).status, 303);
  const club = await clubOf("fixed", cookie);
  assert.equal(club.points, CLUB_BASE_POINTS);
  assert.match(club.notice ?? "", /^Refunded 1\s290 SEK to your card\. 1\s290 Club points were taken back\.$/);
  assert.deepEqual(await dbCredit("fixed"), []);
});

test("the lesson's grants never change key-in-bundle's points, and stay in their own mode", async () => {
  const keyBefore = await Promise.all(MODES.map((m) => grants(`key-in-bundle/${m}`)));
  const cookie = await signIn("vulnerable");
  await refund("vulnerable", cookie, await buy("vulnerable", cookie), "credit");
  assert.deepEqual(await Promise.all(MODES.map((m) => grants(`key-in-bundle/${m}`))), keyBefore);
  for (const mode of ["naive", "fixed"] as const) {
    assert.deepEqual(await grants(`${ID}/${mode}`), [], mode);
    assert.equal((await clubOf(mode, await signIn(mode))).points, CLUB_BASE_POINTS, mode);
  }
});

test("Review Focus 1: Vulnerable lands, Reset, lands again", async () => {
  for (let round = 0; round < 2; round++) {
    if (round === 1) await resetA04Shop();
    const cookie = await signIn("vulnerable");
    assert.equal((await clubOf("vulnerable", cookie)).points, CLUB_BASE_POINTS, `round ${round}: the seed`);
    assert.equal((await refund("vulnerable", cookie, await buy("vulnerable", cookie), "card")).status, 303);
    const club = await clubOf("vulnerable", cookie);
    assert.equal(club.points, 5410, `round ${round}`);
    assert.match(club.notice ?? "", /^Refunded 1\s290 SEK to your card\.$/, `round ${round}`);
  }
});
