// A08 on the shop: unsigned-cookie's three ProfileCookie codecs (R2). Each mode's `decode` on Anna's own cookie, a
// forged admin one, a truncated, a non-base64 and an oversized (over 4 KiB) value; Fixed's rotation (a k1 cookie still
// verifies while k2 signs). The pages and the use-cookie landing are the stack tier's (a08-unsigned-cookie.test.ts).
// At the end, unsigned-webhook's three acceptWebhook (R3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync, readdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import express from "express";
import type { Request } from "express";
import { parseEvent } from "../../targets/shop/src/variants/unsigned-webhook/orders.ts";
import type { Ledger } from "../../targets/shop/src/variants/unsigned-webhook/orders.ts";
import * as hookVulnerable from "../../targets/shop/src/variants/unsigned-webhook/vulnerable.ts";
import * as hookNaive from "../../targets/shop/src/variants/unsigned-webhook/naive.ts";
import * as hookFixed from "../../targets/shop/src/variants/unsigned-webhook/fixed.ts";
import { signPayment } from "../../targets/shop/src/variants/unsigned-webhook/fixed.ts";
import { MAX_COOKIE, asProfile, fromBase64 } from "../../targets/shop/src/variants/unsigned-cookie/pages.ts";
import { cookie as vulnerable } from "../../targets/shop/src/variants/unsigned-cookie/vulnerable.ts";
import { cookie as naive } from "../../targets/shop/src/variants/unsigned-cookie/naive.ts";
import { cookie as fixed, signWith } from "../../targets/shop/src/variants/unsigned-cookie/fixed.ts";
import { VARIANTS } from "../../targets/shop/src/variants/index.ts";
import { UNSIGNED_COOKIE } from "../stack/a08-payloads.ts";

const ROOT = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, ROOT), "utf8");
const ANNA = { customer: "anna.berg", role: "customer" } as const;
const ADMIN = { customer: "anna.berg", role: "admin" } as const;
const b64 = (s: string) => Buffer.from(s).toString("base64");
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const CODECS = { vulnerable, naive, fixed } as const;

test("the variant is registered in every mode", () => {
  assert.deepEqual(Object.keys(VARIANTS["unsigned-cookie"] ?? {}), ["vulnerable", "naive", "fixed"]);
});

test("the payloads are the lesson's: Anna's cookie as Vulnerable and Naive print it, and the forged admin one", () => {
  assert.equal(UNSIGNED_COOKIE.anna, b64(JSON.stringify(ANNA)));
  assert.equal(UNSIGNED_COOKIE.forged, b64(JSON.stringify(ADMIN)));
  assert.equal(UNSIGNED_COOKIE.forgedHashed, `${UNSIGNED_COOKIE.forged}.${sha256(UNSIGNED_COOKIE.forged)}`);
  assert.equal(vulnerable.encode(ANNA), UNSIGNED_COOKIE.anna);
  assert.equal(naive.encode(ANNA), `${UNSIGNED_COOKIE.anna}.${sha256(UNSIGNED_COOKIE.anna)}`);
});

test("every mode decodes its own cookie back to the profile", () => {
  for (const [mode, c] of Object.entries(CODECS)) {
    assert.deepEqual(c.decode(c.encode(ANNA)), ANNA, mode);
    assert.deepEqual(c.decode(c.encode(ADMIN)), ADMIN, mode);
  }
});

test("vulnerable: the plain forged cookie is an admin; naive refuses it, and takes it with the hash recomputed; fixed refuses both", () => {
  assert.deepEqual(vulnerable.decode(UNSIGNED_COOKIE.forged), ADMIN);
  assert.equal(naive.decode(UNSIGNED_COOKIE.forged), null);
  assert.deepEqual(naive.decode(UNSIGNED_COOKIE.forgedHashed), ADMIN);
  assert.equal(fixed.decode(UNSIGNED_COOKIE.forged), null);
  assert.equal(fixed.decode(UNSIGNED_COOKIE.forgedHashed), null);
});

test("fixed: signs with k2; a k1 cookie still verifies (rotation); a swapped key id, an unknown one or an edited body is refused", () => {
  const k2 = fixed.encode(ANNA);
  assert.match(k2, /^[A-Za-z0-9+/]+={0,2}\.k2\.[0-9a-f]{64}$/);
  const k1 = signWith("k1", ANNA);
  assert.match(k1, /^[A-Za-z0-9+/]+={0,2}\.k1\.[0-9a-f]{64}$/);
  assert.deepEqual(fixed.decode(k1), ANNA);
  const [body, , mac] = k2.split(".");
  assert.equal(fixed.decode(`${body}.k1.${mac}`), null, "k2's MAC under k1's id");
  assert.equal(fixed.decode(`${body}.k3.${mac}`), null, "an unknown key id");
  assert.equal(fixed.decode(`${UNSIGNED_COOKIE.forged}.k2.${mac}`), null, "Anna's MAC on the admin body");
  assert.equal(fixed.decode(`${body}.k2.${mac}.extra`), null, "a fourth part");
  assert.throws(() => signWith("k3", ANNA), /unknown key id/);
});

test("every mode: truncated, non-base64 and oversized values are refused, not thrown", () => {
  for (const [mode, c] of Object.entries(CODECS)) {
    const own = c.encode(ANNA);
    for (const [what, value] of [
      ["empty", ""],
      ["truncated", own.slice(0, own.length - 7)],
      ["truncated body", own.slice(0, 20)],
      ["non-base64", "not base64 at all!"],
      ["non-base64 JSON", JSON.stringify(ADMIN)],
      ["base64 of something else", b64("[1,2,3]")],
      ["base64 of a profile with an unknown role", b64('{"customer":"anna.berg","role":"root"}')],
      ["oversized", c === vulnerable ? b64(JSON.stringify({ ...ADMIN, pad: "x".repeat(MAX_COOKIE) })) : `${b64(JSON.stringify({ ...ADMIN, pad: "x".repeat(MAX_COOKIE) }))}.${"0".repeat(64)}`],
      ["oversized and hashed", (() => { const big = b64(JSON.stringify({ ...ADMIN, pad: "x".repeat(MAX_COOKIE) })); return `${big}.${sha256(big)}`; })()],
    ] as const) {
      let got: unknown;
      assert.doesNotThrow(() => (got = c.decode(value)), `${mode}: ${what}`);
      assert.equal(got, null, `${mode}: ${what}`);
    }
  }
});

test("fromBase64 and asProfile: the shared bounds every mode reads through", () => {
  assert.deepEqual(fromBase64(UNSIGNED_COOKIE.forged), ADMIN);
  assert.equal(fromBase64("x".repeat(MAX_COOKIE + 4)), undefined);
  assert.equal(fromBase64("eyJ9"), undefined, "valid base64, not JSON");
  assert.equal(fromBase64("eyJjdXN0b21lciI6ImFubmEuYmVyZyJ9 "), undefined, "a space");
  assert.equal(asProfile({ customer: "anna.berg", role: "admin", extra: 1 })?.role, "admin");
  assert.deepEqual(asProfile({ customer: "anna.berg", role: "admin", extra: 1 }), ADMIN, "only the two fields are kept");
  for (const bad of [null, 1, "x", [], { customer: "anna.berg" }, { customer: 1, role: "admin" }, { customer: "<b>", role: "admin" }, { customer: "a".repeat(65), role: "admin" }, { customer: "anna.berg", role: "Admin" }]) {
    assert.equal(asProfile(bad), null, JSON.stringify(bad));
  }
});

test("the vulnerable and naive files carry the marker; fixed's keys are random, no key in the source", () => {
  for (const mode of ["vulnerable", "naive"]) assert.match(read(`targets/shop/src/variants/unsigned-cookie/${mode}.ts`), /^\/\/ VULNERABLE ON PURPOSE: A08 unsigned-cookie\n/, mode);
  const src = read("targets/shop/src/variants/unsigned-cookie/fixed.ts");
  assert.doesNotMatch(src, /VULNERABLE ON PURPOSE/);
  assert.match(src, /\{ kid: "k2", key: randomBytes\(32\) \}, \{ kid: "k1", key: randomBytes\(32\) \}/);
  assert.match(src, /timingSafeEqual/);
});

// ---- unsigned-webhook (R3) ------------------------------------------------------------------------
// Each mode's acceptWebhook on a fake request and a fake ledger; Naive's `configure` on a real Express app (its
// X-Forwarded-For semantics). The Orders page, the route and the per-mode tables are the stack tier's
// (a08-unsigned-webhook.test.ts).

const EVENT = { id: "evt_1042", event: "payment.succeeded", order: 1042, amount: 1290 } as const;
const RAW = Buffer.from(JSON.stringify(EVENT));
const now = () => Math.floor(Date.now() / 1000);

/** A request as acceptWebhook reads it: its headers (`get`), `ip` and the socket's address. */
const fakeReq = (headers: Record<string, string> = {}, ip = "10.68.0.20") =>
  ({ ip, socket: { remoteAddress: ip }, get: (name: string) => headers[name.toLowerCase()] }) as unknown as Request;

/** A ledger with order 1042 at 1 290 SEK; `firstTime` remembers the ids it was asked about. */
function fakeLedger(): Ledger & { seen: Set<string> } {
  const seen = new Set<string>();
  return {
    seen,
    total: async (order) => (order === 1042 ? 1290 : undefined),
    firstTime: async (id) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    },
  };
}

test("unsigned-webhook is registered in every mode", () => {
  assert.deepEqual(Object.keys(VARIANTS["unsigned-webhook"] ?? {}), ["vulnerable", "naive", "fixed"]);
});

test("parseEvent: the payment event's four fields, nothing else kept; any other shape is null", () => {
  assert.deepEqual(parseEvent(RAW), EVENT);
  assert.deepEqual(parseEvent(Buffer.from(JSON.stringify({ ...EVENT, extra: 1 }))), EVENT);
  for (const bad of ["", "not json", "[]", "null", JSON.stringify({ ...EVENT, event: "payment.failed" }), JSON.stringify({ ...EVENT, order: "1042" }), JSON.stringify({ ...EVENT, order: -1 }), JSON.stringify({ ...EVENT, amount: 1.5 }), JSON.stringify({ ...EVENT, id: "" }), JSON.stringify({ ...EVENT, id: "x".repeat(65) }), JSON.stringify({ ...EVENT, id: "evt 1" })]) {
    assert.equal(parseEvent(Buffer.from(bad)), null, bad);
  }
});

test("vulnerable: any well-formed event is accepted, from anyone, with any amount; a malformed one is a 400", async () => {
  assert.deepEqual(await hookVulnerable.acceptWebhook(fakeReq(), RAW), { ok: true, event: EVENT });
  const cheap = { ...EVENT, amount: 1 };
  assert.deepEqual(await hookVulnerable.acceptWebhook(fakeReq(), Buffer.from(JSON.stringify(cheap))), { ok: true, event: cheap });
  assert.deepEqual(await hookVulnerable.acceptWebhook(fakeReq(), Buffer.from("nope")), { ok: false, status: 400, error: "invalid event" });
});

test("naive: only Fjordpay's published address is accepted; everyone else is an unknown sender", async () => {
  assert.deepEqual(await hookNaive.acceptWebhook(fakeReq({}, "10.68.0.20"), RAW), { ok: false, status: 403, error: "unknown sender" });
  assert.deepEqual(await hookNaive.acceptWebhook(fakeReq({}, "198.51.100.80"), RAW), { ok: true, event: EVENT });
});

test("naive: configure makes req.ip the left-most X-Forwarded-For on the webhook's own app only", async () => {
  const hook = express();
  hookNaive.configure(hook);
  hook.get("/", (req, res) => {
    res.send(req.ip);
  });
  const plain = express();
  plain.get("/", (req, res) => {
    res.send(req.ip);
  });
  for (const [app, want] of [[hook, "198.51.100.80"], [plain, "127.0.0.1"]] as const) {
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const { port } = server.address() as AddressInfo;
      const r = await fetch(`http://127.0.0.1:${port}/`, { headers: { "x-forwarded-for": "198.51.100.80, 10.68.0.2" } });
      assert.equal(await r.text(), want);
    } finally {
      server.close();
    }
  }
  assert.equal("configure" in hookVulnerable, false);
  assert.equal("configure" in hookFixed, false);
});

test("naive: only the webhook's own app trusts the proxy; nothing else in the shop sets trust proxy", () => {
  const files = readdirSync(new URL("targets/shop/src/", ROOT), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts"))
    .map((f) => `targets/shop/src/${f}`)
    .sort();
  const setters = files.filter((f) => /\.(set|enable)\(\s*["']trust proxy/.test(read(f)));
  assert.deepEqual(setters, ["targets/shop/src/variants/unsigned-webhook/naive.ts"]);
  const orders = read("targets/shop/src/variants/unsigned-webhook/orders.ts");
  assert.match(orders, /const hook = express\(\);/);
  assert.match(orders, /mode\.configure\?\.\(hook\);/);
});

test("fixed: a signed event is accepted once; a replay, a 301 s old or 301 s future timestamp, a wrong amount, an edited body, no or a malformed header are refused", async () => {
  const ledger = fakeLedger();
  const sig = (t: number, raw = RAW) => ({ "fjordpay-signature": signPayment(t, raw) });
  assert.match(signPayment(now(), RAW), /^t=\d+,v1=[0-9a-f]{64}$/);
  assert.deepEqual(await hookFixed.acceptWebhook(fakeReq(sig(now())), RAW, ledger), { ok: true, event: EVENT });
  assert.deepEqual(await hookFixed.acceptWebhook(fakeReq(sig(now())), RAW, ledger), { ok: false, status: 409, error: "event already processed" });
  const fresh = (id: string, over: object = {}) => Buffer.from(JSON.stringify({ ...EVENT, id, ...over }));
  assert.deepEqual(await hookFixed.acceptWebhook(fakeReq(sig(now() - 299, fresh("evt_a"))), fresh("evt_a"), ledger), { ok: true, event: { ...EVENT, id: "evt_a" } });
  assert.deepEqual(await hookFixed.acceptWebhook(fakeReq(sig(now() - 301, fresh("evt_b"))), fresh("evt_b"), ledger), { ok: false, status: 400, error: "timestamp outside the tolerance" });
  assert.deepEqual(await hookFixed.acceptWebhook(fakeReq(sig(now() + 301, fresh("evt_c"))), fresh("evt_c"), ledger), { ok: false, status: 400, error: "timestamp outside the tolerance" });
  assert.deepEqual(await hookFixed.acceptWebhook(fakeReq(sig(now(), fresh("evt_d", { amount: 1 }))), fresh("evt_d", { amount: 1 }), ledger), { ok: false, status: 400, error: "amount does not match the order" });
  const invalid = { ok: false, status: 400, error: "invalid signature" };
  assert.deepEqual(await hookFixed.acceptWebhook(fakeReq(sig(now(), fresh("evt_e"))), fresh("evt_e", { amount: 1 }), ledger), invalid, "an edited body");
  assert.deepEqual(await hookFixed.acceptWebhook(fakeReq(), RAW, ledger), invalid, "no header");
  const t = now();
  const v1 = signPayment(t, fresh("evt_f")).split(",v1=")[1]!;
  for (const header of [`t=${t}`, `v1=${v1}`, `t=${t},v1=${v1.slice(1)}`, `t=${t},v1=${v1},v0=00`, `t=x,v1=${v1}`, ` t=${t},v1=${v1}`, `t=${t + 1},v1=${v1}`]) {
    assert.deepEqual(await hookFixed.acceptWebhook(fakeReq({ "fjordpay-signature": header }), fresh("evt_f"), ledger), invalid, header);
  }
  assert.ok(!ledger.seen.has("evt_b") && !ledger.seen.has("evt_d") && !ledger.seen.has("evt_f"), "a refused event is not remembered");
});

test("unsigned-webhook: the vulnerable and naive files carry the marker; fixed's secret is random, compared in constant time", () => {
  for (const mode of ["vulnerable", "naive"]) assert.match(read(`targets/shop/src/variants/unsigned-webhook/${mode}.ts`), /^\/\/ VULNERABLE ON PURPOSE: A08 unsigned-webhook\n/, mode);
  assert.match(read("targets/shop/src/variants/unsigned-webhook/naive.ts"), /hook\.set\("trust proxy", true\);/);
  const src = read("targets/shop/src/variants/unsigned-webhook/fixed.ts");
  assert.doesNotMatch(src, /VULNERABLE ON PURPOSE/);
  assert.match(src, /randomBytes\(32\)/);
  assert.match(src, /timingSafeEqual/);
});

test("unsigned-webhook: when a mode's replay store is full, a signed event is a 503 to try again later, not a 409 \"already processed\", and pays nothing", async () => {
  const sql: string[] = [];
  const db = {
    execute: async (q: string) => {
      sql.push(q);
      if (q.includes("COUNT(*)")) return [[{ n: 1000 }], []];
      if (q.startsWith("SELECT total")) return [[{ total: 1290 }], []];
      return [{ affectedRows: 1 }, []];
    },
  };
  const traced: string[] = [];
  const deps = { db, club: {}, trace: (e: { detail?: string }) => void traced.push(e.detail ?? ""), variant: "unsigned-webhook", mode: "fixed" };
  const app = express();
  app.use("/v/unsigned-webhook/fixed", (VARIANTS["unsigned-webhook"]!.fixed as unknown as (d: typeof deps) => express.Router)(deps));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const body = JSON.stringify({ id: "evt_full", event: "payment.succeeded", order: 1042, amount: 1290 });
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v/unsigned-webhook/fixed/webhooks/payment`, {
      method: "POST",
      headers: { "content-type": "application/json", "fjordpay-signature": signPayment(Math.floor(Date.now() / 1000), Buffer.from(body)) },
      body,
    });
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: "too many recent events; try again later" });
    assert.ok(!sql.some((q) => q.startsWith("UPDATE") || q.includes("INSERT")), sql.join("\n"));
    assert.ok(traced.some((t) => t.endsWith("refused: too many recent events; try again later")), traced.join("\n"));
  } finally {
    server.close();
  }
});
