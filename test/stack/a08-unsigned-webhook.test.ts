// A08 unsigned-webhook: Fjordpay tells the shop a payment arrived with `POST <mode>/webhooks/payment`, and the shop
// marks the order paid. Vulnerable believes any POST, so Anna's own `curl` turns her order 1042 "Paid · Ready to ship"
// without paying. Naive accepts only Fjordpay's published address, but the webhook's app trusts X-Forwarded-For:
// the plain curl is a 403 "unknown sender", the one claiming 198.51.100.80 is paid. Fixed checks Fjordpay's
// signature over the timestamp and the raw body (±300 s), remembers each event id once and compares the amount
// with the order: both curls are a 400 "invalid signature", and an event Fjordpay really signed (the loopback test
// hook) marks the order paid, once.
import { afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, a08Base, closeTraceCursors, compose, demoFences, getPage, inAttacker, postForm, resetA08Shop, restoreShopUsers, shopSql, traceCursor } from "./helpers.ts";
import { UNSIGNED_WEBHOOK, UNSIGNED_WEBHOOK_ANSWERS, UNSIGNED_WEBHOOK_AWAITING, UNSIGNED_WEBHOOK_PAID } from "./a08-payloads.ts";

const ID = "unsigned-webhook";
const LESSON = "A08/webhooks/unsigned-payment-webhook.md";
type Mode = "vulnerable" | "naive" | "fixed";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const base = (mode: Mode) => a08Base(ID, mode);
const ANNA = { customer: "anna.berg", secret: "midsommar-pole-7" }; // secret-scan:allow
const ERIK = { customer: "erik.lund", secret: "lingonberry-2021" }; // secret-scan:allow
const curl = (mode: Mode, spoof = false) =>
  `curl -s -X POST -H 'Content-Type: application/json'${spoof ? ` -H 'X-Forwarded-For: ${UNSIGNED_WEBHOOK.spoofedSender}'` : ""} -d '${UNSIGNED_WEBHOOK.body}' http://10.68.0.11:3000/v/${ID}/${mode}/webhooks/payment`;
const now = () => Math.floor(Date.now() / 1000);

before(restoreShopUsers);
beforeEach(resetA08Shop);
afterEach(closeTraceCursors);

/** The attacker's lines; fails the test on a non-zero exit. */
async function attacker(...lines: string[]): Promise<string> {
  const r = await inAttacker(lines, 10_000);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout;
}

/** A signed-in cookie for the mode (the storefront's session). */
async function signIn(mode: Mode, who = ANNA): Promise<string> {
  const r = await postForm(`${base(mode)}login`, who);
  assert.equal(r.status, 303, `${mode}: sign-in as ${who.customer}`);
  return r.setCookies.map((c) => c.split(";")[0]!).join("; ");
}

/** The status order 1042 shows on Anna's Orders page in the mode. */
async function status1042(mode: Mode, cookie?: string): Promise<string> {
  const page = await getPage(`${base(mode)}orders`, cookie ?? (await signIn(mode)));
  assert.equal(page.status, 200, `${mode}: Orders`);
  const m = /<td>#1042<\/td>[\s\S]*?<span class="badge [^"]*">([^<]+)<\/span>[\s\S]*?<td class="num">1\s290 SEK<\/td>/.exec(page.text);
  assert.ok(m, `${mode}: order #1042 with 1 290 SEK on the page`);
  return m[1]!;
}

/** Fjordpay's Signature header for `body` at `t`, from the shop's loopback-only test hook (Fixed's secret never leaves it). */
async function fjordpaySign(body: string, t: number): Promise<string> {
  const script = "fetch('http://127.0.0.1:3000/__test/a08/webhook-sign?t='+process.argv[1],{method:'POST',headers:{'content-type':'application/json'},body:process.argv[2]}).then(r=>r.text()).then(t=>console.log(t))";
  const r = await compose("exec", "-T", "shop", "node", "-e", script, String(t), body);
  assert.equal(r.code, 0, r.stderr);
  const header = r.stdout.trim();
  assert.match(header, /^t=\d+,v1=[0-9a-f]{64}$/);
  return header;
}

/** POSTs `body` to the mode's webhook through the gateway, with extra headers. */
async function deliver(mode: Mode, body: string, headers: Record<string, string> = {}): Promise<{ status: number; text: string }> {
  const r = await fetch(`${base(mode)}webhooks/payment`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body, signal: AbortSignal.timeout(10_000) });
  return { status: r.status, text: await r.text() };
}

test("the lesson's fences are the brief's: per mode a sign-in, Orders, the curl (and Naive's with X-Forwarded-For), Orders", async () => {
  assert.deepEqual(await demoFences(LESSON), [curl("vulnerable"), curl("naive"), curl("naive", true), curl("fixed"), curl("fixed", true)]);
  assert.deepEqual(await demoFences(LESSON, "victim"), Array(3).fill([ANNA.customer, ANNA.secret]).flat());
  assert.deepEqual(await demoFences(LESSON, "victim-link"), Array(5).fill("orders"));
});

test("Orders needs a sign-in; Anna's shows order 1042 awaiting payment in every mode, Erik's has no order 1042", async () => {
  for (const mode of MODES) {
    const none = await getPage(`${base(mode)}orders`);
    assert.deepEqual([none.status, none.location], [303, `/v/${ID}/${mode}/login`], mode);
    assert.equal(await status1042(mode), UNSIGNED_WEBHOOK_AWAITING, mode);
    const erik = await getPage(`${base(mode)}orders`, await signIn(mode, ERIK));
    assert.equal(erik.status, 200, mode);
    assert.doesNotMatch(erik.text, /#1042/, mode);
    assert.match(erik.text, /No orders yet\./, mode);
  }
});

test("vulnerable: Anna's curl is received, and her Orders page shows order 1042 Paid · Ready to ship; the trace says who sent it", async () => {
  const anna = await signIn("vulnerable");
  assert.equal(await status1042("vulnerable", anna), UNSIGNED_WEBHOOK_AWAITING);
  const trace = await traceCursor(ID, "shop", "vulnerable");
  assert.equal(await attacker(curl("vulnerable")), UNSIGNED_WEBHOOK_ANSWERS.vulnerable.plain[1]);
  assert.equal(await status1042("vulnerable", anna), UNSIGNED_WEBHOOK_PAID);
  const seen = await trace.next((e) => e["mode"] === "vulnerable" && e["kind"] === "connection");
  assert.equal(seen["detail"], "webhook from 10.68.0.20 (req.ip 10.68.0.20): payment.succeeded, order 1042, 1290 SEK, marked paid");
});

test("naive: the plain curl is a 403 unknown sender and the order still awaits payment; with X-Forwarded-For: 198.51.100.80 it is paid", async () => {
  const anna = await signIn("naive");
  const trace = await traceCursor(ID, "shop", "naive");
  assert.equal(await attacker(curl("naive")), UNSIGNED_WEBHOOK_ANSWERS.naive.plain[1]);
  assert.equal((await attacker(`${curl("naive")} -o /dev/null -w '%{http_code}'`)).trim(), "403");
  const note = await trace.next((e) => e["mode"] === "naive" && e["kind"] === "note");
  assert.equal(note["detail"], "webhook from 10.68.0.20 (req.ip 10.68.0.20) refused: unknown sender");
  assert.equal(await status1042("naive", anna), UNSIGNED_WEBHOOK_AWAITING);
  assert.equal(await attacker(curl("naive", true)), UNSIGNED_WEBHOOK_ANSWERS.naive.spoofed[1]);
  const seen = await trace.next((e) => e["mode"] === "naive" && e["kind"] === "connection");
  assert.equal(seen["detail"], "webhook from 10.68.0.20 (req.ip 198.51.100.80): payment.succeeded, order 1042, 1290 SEK, marked paid");
  assert.equal(await status1042("naive", anna), UNSIGNED_WEBHOOK_PAID);
});

test("fixed: both curls are a 400 invalid signature and the order still awaits payment", async () => {
  const anna = await signIn("fixed");
  for (const spoof of [false, true]) {
    assert.equal(await attacker(curl("fixed", spoof)), UNSIGNED_WEBHOOK_ANSWERS.fixed[spoof ? "spoofed" : "plain"][1], `spoofed: ${spoof}`);
    assert.equal((await attacker(`${curl("fixed", spoof)} -o /dev/null -w '%{http_code}'`)).trim(), "400");
  }
  assert.equal(await status1042("fixed", anna), UNSIGNED_WEBHOOK_AWAITING);
});

test("fixed: an event Fjordpay signed marks the order Paid once; a replay, a 301 s old timestamp and a wrong amount are refused", async () => {
  const anna = await signIn("fixed");
  const body = UNSIGNED_WEBHOOK.body;
  const header = await fjordpaySign(body, now());

  const stale = '{"id":"evt_stale","event":"payment.succeeded","order":1042,"amount":1290}';
  assert.deepEqual(await deliver("fixed", stale, { "fjordpay-signature": await fjordpaySign(stale, now() - 301) }), { status: 400, text: '{"error":"timestamp outside the tolerance"}' });
  const cheap = '{"id":"evt_cheap","event":"payment.succeeded","order":1042,"amount":1}';
  assert.deepEqual(await deliver("fixed", cheap, { "fjordpay-signature": await fjordpaySign(cheap, now()) }), { status: 400, text: '{"error":"amount does not match the order"}' });
  assert.deepEqual(await deliver("fixed", body, { "fjordpay-signature": header.replace(/v1=./, (s) => (s.endsWith("0") ? "v1=1" : "v1=0")) }), { status: 400, text: '{"error":"invalid signature"}' });
  assert.equal(await status1042("fixed", anna), UNSIGNED_WEBHOOK_AWAITING, "nothing refused changed the order");

  assert.deepEqual(await deliver("fixed", body, { "fjordpay-signature": header }), { status: 200, text: '{"received":true}' });
  assert.equal(await status1042("fixed", anna), UNSIGNED_WEBHOOK_PAID);
  assert.deepEqual(await deliver("fixed", body, { "fjordpay-signature": header }), { status: 409, text: '{"error":"event already processed"}' });
  assert.equal((await shopSql(`SELECT COUNT(*) FROM nordvik_a08.a08_events WHERE scope = '${ID}/fixed'`)).trim(), "1", "one event remembered");
});

test("orders are scoped per mode: Vulnerable's paid order leaves Naive's and Fixed's awaiting payment", async () => {
  assert.equal(await attacker(curl("vulnerable")), '{"received":true}');
  assert.equal(await status1042("vulnerable"), UNSIGNED_WEBHOOK_PAID);
  assert.equal(await status1042("naive"), UNSIGNED_WEBHOOK_AWAITING);
  assert.equal(await status1042("fixed"), UNSIGNED_WEBHOOK_AWAITING);
});

test("an unknown order is a 404; a malformed event a 400; a body over 8 KiB a 413", async () => {
  assert.deepEqual(await deliver("vulnerable", '{"id":"evt_9","event":"payment.succeeded","order":9999,"amount":1}'), { status: 404, text: '{"error":"unknown order"}' });
  assert.deepEqual(await deliver("vulnerable", "not json"), { status: 400, text: '{"error":"invalid event"}' });
  for (const mode of MODES) {
    const big = JSON.stringify({ id: "evt_big", event: "payment.succeeded", order: 1042, amount: 1290, pad: "x".repeat(8 * 1024) });
    assert.equal((await deliver(mode, big)).status, 413, mode);
  }
  assert.equal(await status1042("vulnerable"), UNSIGNED_WEBHOOK_AWAITING);
});

test("the signing hook answers loopback only: 404 through the gateway and from the attacker box", async () => {
  const gateway = await fetch(`${ORIGINS.shop}/__test/a08/webhook-sign?t=1`, { method: "POST", headers: { "content-type": "application/json" }, body: UNSIGNED_WEBHOOK.body });
  assert.equal(gateway.status, 404);
  assert.equal((await attacker(`curl -s -o /dev/null -w '%{http_code}' -X POST -d x 'http://10.68.0.11:3000/__test/a08/webhook-sign?t=1'`)).trim(), "404");
});

test("the payload table: each mode answers the plain and the spoofed event as UNSIGNED_WEBHOOK_ANSWERS says", async () => {
  for (const mode of MODES) {
    for (const which of ["plain", "spoofed"] as const) {
      await resetA08Shop();
      const r = await deliver(mode, UNSIGNED_WEBHOOK.body, which === "spoofed" ? { "x-forwarded-for": UNSIGNED_WEBHOOK.spoofedSender } : {});
      assert.deepEqual([r.status, r.text], [...UNSIGNED_WEBHOOK_ANSWERS[mode][which]], `${mode} ${which}`);
      assert.equal(await status1042(mode), r.status === 200 ? UNSIGNED_WEBHOOK_PAID : UNSIGNED_WEBHOOK_AWAITING, `${mode} ${which}`);
    }
  }
});
