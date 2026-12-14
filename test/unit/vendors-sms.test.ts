// API4:2023 sms-cost-amplification: Fjordtext SMS, the paid SMS provider stand-in at api.fjordtext.example on the vendor
// stand-in. Only its clients' addresses, only with its key; it sends and prices a text (89 öre), at most 500 per mode in
// any 10 minutes, and keeps no bill and no text (P-F8): the portal's own receipts are the bill (Ruling CR-1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { MAX_PER_MODE, MODES, PRICE_ORE, SMS_HOST, SMS_KEY, WINDOW_MS, createSms, hasSmsKey } from "../../targets/services/src/vendors/sms.ts";

const LOOPBACK = new Set(["127.0.0.1"]);
const AUTH = { authorization: `Bearer ${SMS_KEY}`, "content-type": "application/json" };
const TEXT = "Your Nordvik sign-in code is 482913. It expires in 10 minutes.";

async function withSms(fn: (base: string, reset: () => void) => Promise<void>, clients: ReadonlySet<string> = LOOPBACK, now?: () => number): Promise<void> {
  const sms = createSms({ clients, ...(now ? { now } : {}) });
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

test("the provider's constants", () => {
  assert.equal(SMS_HOST, "api.fjordtext.example");
  assert.equal(SMS_KEY, "DEMO-FJORDTEXT-KEY-NOT-REAL"); // secret-scan:allow
  assert.equal(PRICE_ORE, 89);
  assert.equal(MAX_PER_MODE, 500);
  assert.equal(WINDOW_MS, 10 * 60_000);
  assert.deepEqual([...MODES], ["vulnerable", "naive", "fixed"]);
});

test("the key check is exact", () => {
  assert.ok(hasSmsKey(`Bearer ${SMS_KEY}`));
  for (const h of [undefined, "", SMS_KEY, `Bearer ${SMS_KEY}x`, `bearer ${SMS_KEY}`, `Bearer ${SMS_KEY.slice(0, -1)}`]) assert.ok(!hasSmsKey(h), String(h));
});

test("an address outside its clients gets 403 on every route, before the key is looked at", async () => {
  await withSms(
    async (base) => {
      for (const r of [await send(base, "vulnerable", { to: "+46701740606", text: TEXT }), await send(base, "vulnerable", { to: "+46701740606", text: TEXT }, { "content-type": "application/json" })]) {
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
    const first = await send(base, "vulnerable", { to: "+46701740606", text: TEXT });
    assert.deepEqual(await first.json(), { id: "msg-1", to: "+46701740606", price_ore: 89 }, "nothing was sent before");
  });
});

test("a send is 201 with the price, and the ids count the mode's texts", async () => {
  await withSms(async (base) => {
    const r = await send(base, "vulnerable", { to: "+46701740606", text: TEXT });
    assert.equal(r.status, 201);
    assert.deepEqual(await r.json(), { id: "msg-1", to: "+46701740606", price_ore: 89 });
    assert.deepEqual(await (await send(base, "vulnerable", { to: "+46701740607", text: TEXT })).json(), { id: "msg-2", to: "+46701740607", price_ore: 89 });
  });
});

test("it has no bill to read: the usage route is gone (the portal's receipts are the bill, Ruling CR-1)", async () => {
  await withSms(async (base) => {
    assert.equal((await send(base, "vulnerable", { to: "+46701740606", text: TEXT })).status, 201);
    for (const mode of MODES) assert.equal((await fetch(`${base}/v1/${mode}/usage`, { headers: AUTH })).status, 404, mode);
  });
});

test("a mode's 501st message in ten minutes is 429; once the oldest is ten minutes old, one more goes out", async () => {
  let clock = 1_000_000;
  await withSms(
    async (base) => {
      for (let i = 0; i < MAX_PER_MODE; i++) {
        assert.equal((await send(base, "fixed", { to: "+46701740606", text: TEXT })).status, 201);
        if (i === 0) clock += 60_000;
      }
      const r = await send(base, "fixed", { to: "+46701740606", text: TEXT });
      assert.equal(r.status, 429);
      assert.deepEqual(await r.json(), { error: "sending limit reached: 500 messages in 10 minutes" });
      assert.equal((await send(base, "naive", { to: "+46701740606", text: TEXT })).status, 201, "another mode's limit is its own");
      // The first text leaves the window: one more fits, then the limit again.
      clock += WINDOW_MS - 60_000;
      assert.equal((await send(base, "fixed", { to: "+46701740606", text: TEXT })).status, 201);
      assert.equal((await send(base, "fixed", { to: "+46701740606", text: TEXT })).status, 429);
      // All of them old: the whole limit again.
      clock += WINDOW_MS;
      for (let i = 0; i < MAX_PER_MODE; i++) assert.equal((await send(base, "fixed", { to: "+46701740606", text: TEXT })).status, 201);
      assert.equal((await send(base, "fixed", { to: "+46701740606", text: TEXT })).status, 429);
    },
    LOOPBACK,
    () => clock,
  );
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
    const most = await send(base, "vulnerable", { to: "+46701740606", text: "x".repeat(160) });
    assert.equal(most.status, 201, "160 characters is the most");
    assert.deepEqual(await most.json(), { id: "msg-1", to: "+46701740606", price_ore: 89 }, "nothing was sent before");
  });
});

test("an unknown mode is no route", async () => {
  await withSms(async (base) => {
    assert.equal((await send(base, "plain", { to: "+46701740606", text: TEXT })).status, 404);
    assert.equal((await send(base, "Vulnerable", { to: "+46701740606", text: TEXT })).status, 404);
  });
});

test("the modes keep separate limits, and reset() empties every one", async () => {
  await withSms(async (base, reset) => {
    for (let i = 0; i < MAX_PER_MODE; i++) assert.equal((await send(base, "vulnerable", { to: "+46701740606", text: TEXT })).status, 201);
    assert.equal((await send(base, "vulnerable", { to: "+46701740606", text: TEXT })).status, 429);
    assert.deepEqual(await (await send(base, "naive", { to: "+46701740607", text: TEXT })).json(), { id: "msg-1", to: "+46701740607", price_ore: 89 });
    reset();
    const r = await send(base, "vulnerable", { to: "+46701740606", text: TEXT });
    assert.equal(r.status, 201, "the limit is empty again");
    assert.deepEqual(await r.json(), { id: "msg-1", to: "+46701740606", price_ore: 89 }, "the ids start again");
  });
});
