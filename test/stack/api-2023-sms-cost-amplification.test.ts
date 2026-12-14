// API4:2023 sms-cost-amplification: the portal's `POST api/sign-in/sms` texts a sign-in code through Fjordtext (the
// vendor stand-in's api.fjordtext.example), billed 0.89 SEK a text, and the back office's Messaging costs bills them from
// the portal's own receipts (CR-1). Vulnerable never limits; Naive limits five a minute per req.ip with trust proxy on,
// so X-Forwarded-For makes a new client every time; Fixed limits three per name and ten per client (the socket's
// address) in 15 minutes and twenty a day, by the server's own count. Every mode answers before it texts, and counts a
// made-up name like a customer's (I1, M1).
import { afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Mode } from "../../packages/trace/src/types.ts";
import { closeTraceCursors, demoFence, demoFences, getPage, inAttacker, portalBase, portalSignIn, portalSql, postForm, requireService, resetSmsLesson, smsBilled, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

const ID = "sms-cost-amplification";
const LESSON = "API4-2023/resource-consumption/sms-cost-amplification.md";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const NEUTRAL = { status: "If the account has a phone number on file, we've texted it a code." };
const LIMITED = { error: "Too many codes requested. Try again later." };
const MALFORMED = { error: 'Send {"customer": "<your customer name>"} as JSON.' };
const ERIK = "+46701740606";

before(async () => {
  await requireService("vendors");
});
beforeEach(resetSmsLesson);
afterEach(closeTraceCursors);

const api = (mode: Mode) => `${portalBase(ID, mode)}/api/sign-in/sms`;
/** One request for a code, as the attacker's curl sends it (raw body, any headers): its status and JSON body. */
async function ask(mode: Mode, body: string, headers: Record<string, string> = {}): Promise<{ status: number; json: unknown; type: string }> {
  const r = await fetch(api(mode), { method: "POST", headers: { "content-type": "application/json", ...headers }, body, signal: AbortSignal.timeout(10_000) });
  const text = await r.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: r.status, json, type: r.headers.get("content-type") ?? "" };
}
const askFor = (mode: Mode, customer: string, headers: Record<string, string> = {}) => ask(mode, JSON.stringify({ customer }), headers);
/** `n` requests one after another; the statuses counted, as `sort | uniq -c` does. */
async function loop(mode: Mode, n: number, customer = "erik.lund", header?: (i: number) => Record<string, string>): Promise<Record<number, number>> {
  const counts: Record<number, number> = {};
  for (let i = 1; i <= n; i++) {
    const r = await askFor(mode, customer, header?.(i));
    counts[r.status] = (counts[r.status] ?? 0) + 1;
  }
  return counts;
}
const sends = async (mode: Mode, where = "true"): Promise<number> => Number(await portalSql(`SELECT count(*) FROM sms_sends WHERE scope = 'sms-cost-amplification/${mode}' AND ${where};`));
/** The newest texted code (a code can be tried only once its text has gone out, after the answer: wait for it). */
async function textedCode(mode: Mode, customer = "erik.lund"): Promise<string> {
  const sql = `SELECT s.code FROM sms_sends s JOIN customers c ON c.id = s.customer_id WHERE s.scope = 'sms-cost-amplification/${mode}' AND c.username = '${customer}' ORDER BY s.id DESC LIMIT 1;`;
  const until = Date.now() + 5_000;
  while (Date.now() < until) {
    const texted = (await portalSql(sql.replace("ORDER BY", "AND s.texted_at IS NOT NULL ORDER BY"))).trim();
    const newest = (await portalSql(sql)).trim();
    if (texted !== "" && texted === newest) return texted;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${mode}: ${customer}'s newest code was never texted`);
}
const newestCode = async (mode: Mode, customer = "erik.lund"): Promise<string> =>
  (await portalSql(`SELECT s.code FROM sms_sends s JOIN customers c ON c.id = s.customer_id WHERE s.scope = 'sms-cost-amplification/${mode}' AND c.username = '${customer}' ORDER BY s.id DESC LIMIT 1;`)).trim();
const admin = (mode: Mode): Promise<string> => portalSignIn(portalBase(ID, mode), "admin", "nordvik-admin-demo-only"); // secret-scan:allow
const messaging = async (mode: Mode, cookie?: string): Promise<PageResult> => getPage(`${portalBase(ID, mode)}/messaging`, cookie ?? (await admin(mode)));
/** The bill page's summary line, as the room reads it. */
const summary = (page: PageResult): string => /<p class="bill-summary">([^<]*)<\/p>/.exec(page.text)?.[1] ?? "";
/**
 * The mode's bill once it holds `n` messages: the portal answers first and texts afterwards, so the last send may still
 * be on its way. For n = 0 it waits a moment, so a text that should never go out had its chance to.
 */
async function billOf(mode: Mode, n: number): Promise<Awaited<ReturnType<typeof smsBilled>>> {
  if (n === 0) await new Promise((r) => setTimeout(r, 300));
  const until = Date.now() + 5_000;
  let bill = await smsBilled(mode);
  while (bill.messages < n && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 100));
    bill = await smsBilled(mode);
  }
  assert.equal(bill.messages, n, `${mode}'s bill`);
  return bill;
}
const asks = async (mode: Mode): Promise<number> => Number(await portalSql(`SELECT count(*) FROM sms_asks WHERE scope = 'sms-cost-amplification/${mode}';`));

test("the lesson's fences are the ones this test runs", async () => {
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["messaging", "messaging", "messaging", "messaging"]);
  assert.deepEqual(await demoFences(LESSON, "victim"), ["admin", "nordvik-admin-demo-only", "admin", "nordvik-admin-demo-only", "admin", "nordvik-admin-demo-only"]); // secret-scan:allow
  assert.equal((await demoFences(LESSON, "attacker-terminal")).length, 5);
});

test("every mode: one request texts Erik's number on file, the neutral 202, and his code signs him in once", async () => {
  for (const mode of MODES) {
    const r = await askFor(mode, "erik.lund");
    assert.equal(r.status, 202, mode);
    assert.deepEqual(r.json, NEUTRAL, mode);
    assert.deepEqual(await billOf(mode, 1), { messages: 1, customers: [{ name: "erik.lund", messages: 1 }] }, mode);
    assert.match((await messaging(mode)).text, new RegExp(`<td class="cell-clip">Erik Lund</td><td>\\${ERIK}</td><td class="num">1</td><td class="num">0\\.89 SEK</td>`), mode);
    const code = await textedCode(mode);
    assert.match(code, /^\d{6}$/);
    const signed = await postForm(`${portalBase(ID, mode)}/login`, { customer: "erik.lund", secret: code });
    assert.equal(signed.status, 303, `${mode}: the code signs Erik in`);
    assert.equal(signed.location, "invoices");
    const cookie = signed.setCookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith("nordvik_portal_session="))!;
    assert.match((await getPage(`${portalBase(ID, mode)}/invoices`, cookie)).text, /Welcome back, erik\.lund/, `${mode}: My invoices`);
    const again = await postForm(`${portalBase(ID, mode)}/login`, { customer: "erik.lund", secret: code });
    assert.equal(again.status, 200, `${mode}: a used code is refused`);
    assert.match(again.text, /That code is wrong or has expired\. Ask for a new one\./);
  }
});

test("every mode: five wrong codes, then the right one is refused (the code takes five tries)", async () => {
  for (const mode of MODES) {
    assert.equal((await askFor(mode, "erik.lund")).status, 202);
    const code = await textedCode(mode);
    for (let i = 1; i <= 5; i++) {
      const wrong = String((Number(code) + i) % 1_000_000).padStart(6, "0");
      assert.equal((await postForm(`${portalBase(ID, mode)}/login`, { customer: "erik.lund", secret: wrong })).status, 200);
    }
    const right = await postForm(`${portalBase(ID, mode)}/login`, { customer: "erik.lund", secret: code });
    assert.equal(right.status, 200, `${mode}: the right code after five wrong ones`);
    assert.match(right.text, /That code is wrong or has expired/);
  }
});

test("every mode: an unknown name, and admin (no number), get the identical 202 and nothing is sent", async () => {
  for (const mode of MODES) {
    for (const name of ["nobody", "admin", "erik.lund.old"]) {
      const r = await askFor(mode, name);
      assert.equal(r.status, 202, `${mode} ${name}`);
      assert.deepEqual(r.json, NEUTRAL);
    }
    await billOf(mode, 0);
    assert.equal(await sends(mode), 0, mode);
  }
});

test("every mode: every bad body is a 400 JSON error, never a 500 or the HTML page, and nothing is sent or recorded (Review Focus 2)", async () => {
  const bodies: Array<[string, Record<string, string>]> = [
    ["", {}],
    ["customer=erik.lund", { "content-type": "application/x-www-form-urlencoded" }],
    ['{"customer":["erik.lund"]}', {}],
    ['{"customer":42}', {}],
    [JSON.stringify({ customer: "x".repeat(65) }), {}],
    ['{"customer":"Erik.Lund"}', {}],
    ['{"customer":', {}],
    [JSON.stringify({ customer: "erik.lund", pad: "x".repeat(2048) }), {}],
  ];
  for (const mode of MODES) {
    for (const [body, headers] of bodies) {
      const r = await ask(mode, body, headers);
      assert.equal(r.status, 400, `${mode}: ${body.slice(0, 40)}`);
      assert.match(r.type, /^application\/json/);
      assert.deepEqual(r.json, MALFORMED);
    }
    await billOf(mode, 0);
    assert.equal(await sends(mode), 0, mode);
  }
});

test("vulnerable: 30 requests are 30 texts, and Messaging costs bills them to Erik; other modes' bills don't move", async () => {
  assert.deepEqual(await loop("vulnerable", 30), { 202: 30 });
  await billOf("vulnerable", 30);
  const page = await messaging("vulnerable");
  assert.equal(page.status, 200);
  assert.equal(summary(page), "30 messages · 26.70 SEK");
  assert.match(page.text, /<td class="cell-clip">Erik Lund<\/td><td>\+46701740606<\/td><td class="num">30<\/td><td class="num">26\.70 SEK<\/td>/);
  for (const other of ["naive", "fixed"] as const) {
    await billOf(other, 0);
    assert.equal(summary(await messaging(other)), "0 messages · 0.00 SEK", other);
  }
});

test("vulnerable: past the provider's 500-message limit the answer stays 202, and the unsent codes are dropped, never triable (Review Focus 3, I1, N1)", async () => {
  // The answer never waits on the provider (M1: its timing would tell a customer's name from a made-up one), so the
  // refusal shows where the operator looks: the bill stops at 500, the trace says "refused by the provider" (CR-5),
  // and the code of an unsent text is kept but dropped: it can't sign anyone in, and no try is forgotten.
  const cursor = await traceCursor(ID, "portal", "vulnerable");
  assert.deepEqual(await loop("vulnerable", 505), { 202: 505 });
  await billOf("vulnerable", 500);
  assert.equal(summary(await messaging("vulnerable")), "500 messages · 445.00 SEK", "the receipts stop at the provider's limit");
  const down = await cursor.next((e) => e["detail"] === "sms: customer=erik.lund → refused by the provider", 10_000);
  assert.ok(down);
  const until = Date.now() + 5_000;
  while ((await sends("vulnerable", "dropped")) < 5 && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
  assert.equal(await sends("vulnerable"), 505);
  assert.equal(await sends("vulnerable", "texted_at IS NOT NULL"), 500);
  assert.equal(await sends("vulnerable", "dropped"), 5);
  assert.equal(await asks("vulnerable"), 505);
  // The newest code was never texted: it is refused, and no try is spent on it.
  const untexted = await newestCode("vulnerable");
  const tried = await postForm(`${portalBase(ID, "vulnerable")}/login`, { customer: "erik.lund", secret: untexted });
  assert.equal(tried.status, 200);
  assert.equal(Number(await portalSql("SELECT count(*) FROM sms_tries t JOIN sms_sends s ON s.id = t.send_id WHERE s.dropped;")), 0);
  const r = await askFor("vulnerable", "anna.berg");
  assert.equal(r.status, 202);
  assert.deepEqual(r.json, NEUTRAL);
});

test("naive: five a minute per address, and a new X-Forwarded-For is a new client; a 100-character one is cut, not a 500 (F10)", async () => {
  assert.deepEqual(await loop("naive", 10), { 202: 5, 429: 5 });
  assert.deepEqual((await askFor("naive", "erik.lund")).json, LIMITED);
  assert.deepEqual(await loop("naive", 10, "erik.lund", (i) => ({ "x-forwarded-for": `10.0.0.${i}` })), { 202: 10 });
  const long = await askFor("naive", "erik.lund", { "x-forwarded-for": "1".repeat(100) });
  assert.equal(long.status, 202);
  assert.equal(await sends("naive", `client = '${"1".repeat(64)}'`), 1);
  await billOf("naive", 16);
  await billOf("vulnerable", 0);
  await billOf("fixed", 0);
});

test("fixed: three per customer, the header changes nothing, another customer still gets three", async () => {
  assert.deepEqual(await loop("fixed", 10), { 202: 3, 429: 7 });
  assert.deepEqual((await askFor("fixed", "erik.lund")).json, LIMITED);
  assert.deepEqual(await loop("fixed", 10, "erik.lund", (i) => ({ "x-forwarded-for": `10.0.0.${i}` })), { 429: 10 });
  assert.deepEqual(await loop("fixed", 5, "anna.berg"), { 202: 3, 429: 2 });
  await billOf("fixed", 6);
  assert.equal(summary(await messaging("fixed")), "6 messages · 5.34 SEK");
});

test("fixed: the daily budget of twenty, counted across customers (P-F17: the rows are today's)", async () => {
  // Eighteen requests today, for Lars (another name): Erik's and Anna's own windows are empty.
  await portalSql("INSERT INTO sms_asks (scope, name, client) SELECT 'sms-cost-amplification/fixed', 'lars.holm', '10.68.0.99' FROM generate_series(1, 18);");
  assert.equal((await askFor("fixed", "erik.lund")).status, 202);
  assert.equal((await askFor("fixed", "erik.lund")).status, 202);
  const third = await askFor("fixed", "anna.berg");
  assert.equal(third.status, 429, "the budget, though Anna has had none");
  assert.deepEqual(third.json, LIMITED);
  assert.equal(await asks("fixed"), 20);
  await billOf("fixed", 2);
});

test("M1, fixed: a customer's name and a made-up one get identical answers, through the limit and past it", async () => {
  const answers = async (name: string) => {
    const out: Array<[number, unknown]> = [];
    for (let i = 0; i < 5; i++) {
      const r = await askFor("fixed", name);
      out.push([r.status, r.json]);
    }
    return out;
  };
  const known = await answers("erik.lund");
  const unknown = await answers("nobody");
  assert.deepEqual(unknown, known);
  assert.deepEqual(known, [[202, NEUTRAL], [202, NEUTRAL], [202, NEUTRAL], [429, LIMITED], [429, LIMITED]]);
  // Admin, a real name with no number, the same.
  assert.deepEqual(await answers("admin"), known);
  await billOf("fixed", 3);
});

test("fixed: parallel requests never overshoot three per customer, ten per client or twenty a day (Review Focus 1, CR-3)", async () => {
  const statuses = async (names: string[]) => (await Promise.all(names.map((n) => askFor("fixed", n)))).map((r) => r.status);
  const one = await statuses(Array.from({ length: 40 }, () => "erik.lund"));
  assert.equal(one.filter((s) => s === 202).length, 3, JSON.stringify(one));
  assert.ok(one.every((s) => s === 202 || s === 429));
  await resetSmsLesson();
  // Every request comes from one client (the gateway's address): ten of them over the four customers, none past three.
  const four = ["erik.lund", "anna.berg", "sofia.nyman", "lars.holm"];
  const spread = await statuses(Array.from({ length: 40 }, (_, i) => four[i % 4]!));
  assert.equal(spread.filter((s) => s === 202).length, 10, JSON.stringify(spread));
  const per = (await portalSql("SELECT count(*) FROM sms_sends WHERE scope = 'sms-cost-amplification/fixed' GROUP BY customer_id;")).trim().split("\n").map(Number);
  assert.equal(per.reduce((a, b) => a + b, 0), 10);
  assert.ok(per.every((n) => n <= 3), JSON.stringify(per));
  assert.equal(Number(await portalSql("SELECT count(DISTINCT client) FROM sms_asks WHERE scope = 'sms-cost-amplification/fixed';")), 1);
  // With fifteen of today's budget gone, forty parallel requests over the four customers leave exactly twenty.
  await resetSmsLesson();
  await portalSql("INSERT INTO sms_asks (scope, name, client) SELECT 'sms-cost-amplification/fixed', 'nobody', '10.68.0.99' FROM generate_series(1, 15);");
  const budget = await statuses(Array.from({ length: 40 }, (_, i) => four[i % 4]!));
  assert.equal(budget.filter((s) => s === 202).length, 5, JSON.stringify(budget));
  assert.equal(await asks("fixed"), 20);
  assert.equal(await sends("fixed"), 5);
});

test("CR-3, fixed: ten per client in 15 minutes over any names, the same 429 for a customer and a made-up name; the header changes nothing", async () => {
  const names = ["erik.lund", "anna.berg", "nobody", "made.up"];
  const statuses: number[] = [];
  for (let i = 0; i < 12; i++) statuses.push((await askFor("fixed", names[i % 4]!, { "x-forwarded-for": `10.0.0.${i}` })).status);
  assert.deepEqual(statuses, [...Array(10).fill(202), 429, 429]);
  // Sofia and a name never asked for: both still under three, both the same 429 at the client's ten.
  const sofia = await askFor("fixed", "sofia.nyman");
  const fresh = await askFor("fixed", "never.asked");
  assert.deepEqual([sofia.status, sofia.json], [429, LIMITED]);
  assert.deepEqual([fresh.status, fresh.json], [429, LIMITED]);
  // From the attacker box (another socket address), Sofia's three are still there.
  const r = await inAttacker([`for i in 1 2 3 4; do curl -s -o /dev/null -w '%{http_code}\\n' -X POST http://portal:3000/v/${ID}/fixed/api/sign-in/sms -H 'content-type: application/json' -d '{"customer":"sofia.nyman"}'; done`], 30_000);
  assert.deepEqual(r.stdout.trim().split("\n"), ["202", "202", "202", "429"]);
  // Erik's three and Anna's three from the gateway's ten, and Sofia's three from the attacker box.
  await billOf("fixed", 9);
});

test("Messaging costs: admins only; a customer gets the 403 page, a signed-out visitor the sign-in", async () => {
  const anna = await portalSignIn(portalBase(ID, "vulnerable"), "anna.berg", "midsommar-pole-7"); // secret-scan:allow
  const denied = await getPage(`${portalBase(ID, "vulnerable")}/messaging`, anna);
  assert.equal(denied.status, 403);
  assert.ok(denied.text.includes("Messaging costs are for Nordvik&#39;s back office."));
  assert.ok(!denied.text.includes("bill-summary"));
  const out = await getPage(`${portalBase(ID, "vulnerable")}/messaging`);
  assert.equal(out.status, 303);
  assert.equal(out.location, `/v/${ID}/vulnerable/login`);
});

test("the trace says what happened to each request, and never carries the code (P-F8)", async () => {
  const cursor = await traceCursor(ID, "portal", "vulnerable");
  assert.equal((await askFor("vulnerable", "erik.lund")).status, 202);
  const note = await cursor.next((e) => e["kind"] === "note" && String(e["detail"]).startsWith("sms: "));
  assert.equal(note["detail"], "sms: customer=erik.lund → sent");
  const code = await textedCode("vulnerable");
  await postForm(`${portalBase(ID, "vulnerable")}/login`, { customer: "erik.lund", secret: code });
  const session = await cursor.next((e) => e["kind"] === "session");
  assert.match(String(session["detail"]), /new session for erik\.lund/);
  // Nothing since the cursor (the request, the sign-in's statements, its session) carries the code.
  await assert.rejects(cursor.next((e) => String(e["detail"]).includes(code), 2_000), /no matching trace event/);
});

test("the Demo, fence by fence: 250 texts on Vulnerable, 255 on Naive, three on Fixed", async () => {
  const run = async (match: RegExp) => {
    const r = await inAttacker([await demoFence(LESSON, "attacker-terminal", match)], 120_000);
    assert.equal(r.code, 0, r.stderr);
    return r.stdout.trim().split("\n").map((l) => l.trim());
  };
  assert.deepEqual(await run(/\/vulnerable\/api\/sign-in\/sms/), ["250 202"]);
  await billOf("vulnerable", 250);
  const v = await messaging("vulnerable");
  assert.equal(summary(v), "250 messages · 222.50 SEK");
  assert.match(v.text, /<td class="cell-clip">Erik Lund<\/td><td>\+46701740606<\/td><td class="num">250<\/td><td class="num">222\.50 SEK<\/td>/);
  assert.deepEqual(await run(/\/naive\/api\/sign-in\/sms -H 'content-type: application\/json' -d/), ["5 202", "245 429"]);
  assert.deepEqual(await run(/\/naive\/api\/sign-in\/sms .*X-Forwarded-For/), ["250 202"]);
  await billOf("naive", 255);
  assert.equal(summary(await messaging("naive")), "255 messages · 226.95 SEK");
  assert.deepEqual(await run(/\/fixed\/api\/sign-in\/sms -H 'content-type: application\/json' -d/), ["3 202", "247 429"]);
  assert.deepEqual(await run(/\/fixed\/api\/sign-in\/sms .*X-Forwarded-For/), ["250 429"]);
  await billOf("fixed", 3);
  assert.equal(summary(await messaging("fixed")), "3 messages · 2.67 SEK");
  assert.equal(summary(await messaging("vulnerable")), "250 messages · 222.50 SEK", "the other modes' attacks left Vulnerable's bill alone");
});

test("the attacker box can't send through Fjordtext (SMS_CLIENTS)", async () => {
  const r = await inAttacker([`curl -s -w ' %{http_code}' -H 'Authorization: Bearer DEMO-FJORDTEXT-KEY-NOT-REAL' -H 'Host: api.fjordtext.example' -H 'content-type: application/json' -d '{"to":"+46701740606","text":"hi"}' http://10.68.0.18/v1/vulnerable/messages`], 10_000); // secret-scan:allow
  assert.match(r.stdout.trim(), /^\{"error":"unknown client"\}\s+403$/);
});
