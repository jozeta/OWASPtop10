// API4:2023 sms-cost-amplification: Fjordtext SMS, the paid SMS provider stand-in at api.fjordtext.example on the vendor
// stand-in. Only its clients' addresses, only with its key; each mode has its own bill (89 öre a message, at most 500);
// it keeps who got how many texts, never what they said (P-F8).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { MAX_PER_MODE, MODES, PRICE_ORE, SMS_HOST, SMS_KEY, createSms, hasSmsKey } from "../../targets/services/src/vendors/sms.ts";

const LOOPBACK = new Set(["127.0.0.1"]);
const AUTH = { authorization: `Bearer ${SMS_KEY}`, "content-type": "application/json" };
const TEXT = "Your Nordvik sign-in code is 482913. It expires in 10 minutes.";

async function withSms(fn: (base: string, reset: () => void) => Promise<void>, clients: ReadonlySet<string> = LOOPBACK): Promise<void> {
  const sms = createSms({ clients });
  const app = express();
  app.use(sms.router);
  app.use((_req, res) => {
    res.status(404).type("text").send("Not found");
  });
  const server = createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, sms.reset);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

const send = (base: string, mode: string, body: unknown, headers: Record<string, string> = AUTH) =>
  fetch(`${base}/v1/${mode}/messages`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
const usage = async (base: string, mode: string) => {
  const r = await fetch(`${base}/v1/${mode}/usage`, { headers: { authorization: AUTH.authorization } });
  assert.equal(r.status, 200);
  return (await r.json()) as { messages: number; cost_ore: number; limit: number; recipients: Array<{ to: string; messages: number }> };
};

test("the provider's constants", () => {
  assert.equal(SMS_HOST, "api.fjordtext.example");
  assert.equal(SMS_KEY, "DEMO-FJORDTEXT-KEY-NOT-REAL"); // secret-scan:allow
  assert.equal(PRICE_ORE, 89);
  assert.equal(MAX_PER_MODE, 500);
  assert.deepEqual([...MODES], ["vulnerable", "naive", "fixed"]);
});

test("the key check is exact", () => {
  assert.ok(hasSmsKey(`Bearer ${SMS_KEY}`));
  for (const h of [undefined, "", SMS_KEY, `Bearer ${SMS_KEY}x`, `bearer ${SMS_KEY}`, `Bearer ${SMS_KEY.slice(0, -1)}`]) assert.ok(!hasSmsKey(h), String(h));
});

test("an address outside its clients gets 403 on every route, before the key is looked at", async () => {
  await withSms(
    async (base) => {
      for (const r of [await send(base, "vulnerable", { to: "+46701740606", text: TEXT }), await fetch(`${base}/v1/vulnerable/usage`, { headers: AUTH }), await fetch(`${base}/v1/vulnerable/usage`)]) {
        assert.equal(r.status, 403);
        assert.deepEqual(await r.json(), { error: "unknown client" });
      }
    },
    new Set(["10.68.0.12"]),
  );
});

test("without the key, or with a wrong one: 401", async () => {
  await withSms(async (base) => {
    for (const headers of [{ "content-type": "application/json" }, { ...AUTH, authorization: "Bearer DEMO-OTHER-KEY" }]) {
      const r = await send(base, "vulnerable", { to: "+46701740606", text: TEXT }, headers);
      assert.equal(r.status, 401);
      assert.deepEqual(await r.json(), { error: "a valid API key is required" });
    }
    assert.equal((await fetch(`${base}/v1/vulnerable/usage`)).status, 401);
    assert.equal((await usage(base, "vulnerable")).messages, 0, "nothing was sent");
  });
});

test("a send is 201 with the price, and the usage counts one message at 89 öre; the text is never kept", async () => {
  await withSms(async (base) => {
    const r = await send(base, "vulnerable", { to: "+46701740606", text: TEXT });
    assert.equal(r.status, 201);
    assert.deepEqual(await r.json(), { id: "msg-1", to: "+46701740606", price_ore: 89 });
    const u = await usage(base, "vulnerable");
    assert.deepEqual(u, { messages: 1, cost_ore: 89, limit: 500, recipients: [{ to: "+46701740606", messages: 1 }] });
    assert.doesNotMatch(JSON.stringify(u), /482913|sign-in code/, "the usage carries no message text (P-F8)");
  });
});

test("the recipients are listed by count, then by number", async () => {
  await withSms(async (base) => {
    for (const to of ["+46701740609", "+46701740606", "+46701740607", "+46701740606", "+46701740607", "+46701740606"]) assert.equal((await send(base, "naive", { to, text: TEXT })).status, 201);
    assert.deepEqual((await usage(base, "naive")).recipients, [
      { to: "+46701740606", messages: 3 },
      { to: "+46701740607", messages: 2 },
      { to: "+46701740609", messages: 1 },
    ]);
  });
});

test("a mode's 501st message is 429 and the usage stays at 500", async () => {
  await withSms(async (base) => {
    for (let i = 0; i < MAX_PER_MODE; i++) assert.equal((await send(base, "fixed", { to: "+46701740606", text: TEXT })).status, 201);
    const r = await send(base, "fixed", { to: "+46701740606", text: TEXT });
    assert.equal(r.status, 429);
    assert.deepEqual(await r.json(), { error: "monthly message limit reached" });
    const u = await usage(base, "fixed");
    assert.equal(u.messages, 500);
    assert.equal(u.cost_ore, 500 * 89);
  });
});

test("a malformed message is 400 and sends nothing", async () => {
  await withSms(async (base) => {
    const bad: unknown[] = [
      { to: "+4670", text: TEXT },
      { to: "0701740606", text: TEXT },
      { to: "+467017406060", text: TEXT },
      { to: "+46701740606", text: "" },
      { to: "+46701740606", text: "x".repeat(161) },
      { to: "+46701740606" },
      { text: TEXT },
      { to: "+46701740606", text: TEXT, from: "Nordvik" },
      { to: ["+46701740606"], text: TEXT },
      [{ to: "+46701740606", text: TEXT }],
      "not json",
      JSON.stringify({ to: "+46701740606", text: "x".repeat(3 * 1024) }),
    ];
    for (const body of bad) {
      const r = await send(base, "vulnerable", body);
      assert.equal(r.status, 400, JSON.stringify(body).slice(0, 80));
    }
    assert.equal((await send(base, "vulnerable", { to: "+46701740606", text: "x".repeat(160) })).status, 201, "160 characters is the most");
    assert.equal((await usage(base, "vulnerable")).messages, 1);
  });
});

test("an unknown mode is no route", async () => {
  await withSms(async (base) => {
    assert.equal((await send(base, "plain", { to: "+46701740606", text: TEXT })).status, 404);
    assert.equal((await fetch(`${base}/v1/Vulnerable/usage`, { headers: AUTH })).status, 404);
  });
});

test("the modes keep separate bills, and reset() empties every one", async () => {
  await withSms(async (base, reset) => {
    assert.equal((await send(base, "vulnerable", { to: "+46701740606", text: TEXT })).status, 201);
    assert.equal((await send(base, "vulnerable", { to: "+46701740606", text: TEXT })).status, 201);
    assert.equal((await send(base, "naive", { to: "+46701740607", text: TEXT })).status, 201);
    assert.equal((await usage(base, "vulnerable")).messages, 2);
    assert.equal((await usage(base, "naive")).messages, 1);
    assert.equal((await usage(base, "fixed")).messages, 0);
    reset();
    for (const m of MODES) assert.deepEqual(await usage(base, m), { messages: 0, cost_ore: 0, limit: 500, recipients: [] });
    const r = await send(base, "vulnerable", { to: "+46701740606", text: TEXT });
    assert.deepEqual(await r.json(), { id: "msg-1", to: "+46701740606", price_ore: 89 }, "the ids start again");
  });
});
