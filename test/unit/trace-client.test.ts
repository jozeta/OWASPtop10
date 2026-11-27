import { test } from "node:test";
import assert from "node:assert/strict";
import { createTracer } from "../../packages/trace/src/client.ts";

const ev = { variant: "sqli-auth-bypass", mode: "vulnerable", kind: "sql", detail: "SELECT 1" } as const;

function watchUnhandled(): { seen: unknown[]; stop: () => void } {
  const seen: unknown[] = [];
  const handler = (e: unknown) => seen.push(e);
  process.on("unhandledRejection", handler);
  return { seen, stop: () => process.off("unhandledRejection", handler) };
}

test("POSTs JSON with service and a numeric at, and passes an abort signal", () => {
  const calls: Array<[string, RequestInit]> = [];
  const fetchImpl = ((url: string, init: RequestInit) => {
    calls.push([url, init]);
    return Promise.resolve(new Response(null, { status: 204 }));
  }) as unknown as typeof fetch;
  createTracer({ service: "shop", endpoint: "http://presenter/trace", fetchImpl })(ev);
  assert.equal(calls.length, 1);
  const [url, init] = calls[0]!;
  assert.equal(url, "http://presenter/trace");
  assert.equal(init.method, "POST");
  assert.equal((init.headers as Record<string, string>)["content-type"], "application/json");
  const body = JSON.parse(String(init.body));
  assert.equal(body.service, "shop");
  assert.equal(body.detail, "SELECT 1");
  assert.equal(typeof body.at, "number");
  assert.ok(init.signal instanceof AbortSignal);
});

test("the default timeout is 500 ms", async () => {
  let abortedAt = 0;
  const start = Date.now();
  const fetchImpl = ((_u: string, init: RequestInit) =>
    new Promise((_res, rej) => {
      init.signal!.addEventListener("abort", () => { abortedAt = Date.now() - start; rej(init.signal!.reason); });
    })) as unknown as typeof fetch;
  const w = watchUnhandled();
  createTracer({ service: "shop", endpoint: "http://x", fetchImpl })(ev);
  await new Promise((r) => setTimeout(r, 1500));
  w.stop();
  assert.ok(abortedAt >= 400 && abortedAt <= 1400, `aborted after ${abortedAt} ms`);
  assert.deepEqual(w.seen, []);
});

test("does not throw or reject when fetch rejects", async () => {
  const w = watchUnhandled();
  const fetchImpl = (() => Promise.reject(new Error("down"))) as unknown as typeof fetch;
  assert.doesNotThrow(() => createTracer({ service: "shop", endpoint: "http://x", fetchImpl })(ev));
  await new Promise((r) => setTimeout(r, 20));
  w.stop();
  assert.deepEqual(w.seen, []);
});

test("does not throw when fetch throws synchronously", () => {
  const fetchImpl = (() => { throw new Error("boom"); }) as unknown as typeof fetch;
  assert.doesNotThrow(() => createTracer({ service: "shop", endpoint: "http://x", fetchImpl })(ev));
});

test("a hanging fetch is aborted after timeoutMs, without errors", async () => {
  let aborted = false;
  const fetchImpl = ((_u: string, init: RequestInit) =>
    new Promise((_res, rej) => {
      init.signal!.addEventListener("abort", () => { aborted = true; rej(init.signal!.reason); });
    })) as unknown as typeof fetch;
  const w = watchUnhandled();
  createTracer({ service: "shop", endpoint: "http://x", fetchImpl, timeoutMs: 20 })(ev);
  await new Promise((r) => setTimeout(r, 80));
  w.stop();
  assert.equal(aborted, true);
  assert.deepEqual(w.seen, []);
});

test("is a no-op when endpoint is undefined", () => {
  let called = false;
  const fetchImpl = (() => { called = true; return Promise.resolve(new Response()); }) as unknown as typeof fetch;
  createTracer({ service: "shop", fetchImpl })(ev);
  assert.equal(called, false);
});

test("truncates a 5000-character detail to 4095 characters plus an ellipsis", () => {
  let body: { detail: string } | undefined;
  const fetchImpl = ((_u: string, init: RequestInit) => {
    body = JSON.parse(String(init.body));
    return Promise.resolve(new Response(null, { status: 204 }));
  }) as unknown as typeof fetch;
  createTracer({ service: "shop", endpoint: "http://x", fetchImpl })({ ...ev, detail: "a".repeat(5000) });
  assert.equal(body!.detail.length, 4096);
  assert.ok(body!.detail.endsWith("\u2026"));
});

test("does not truncate a detail of exactly 4096 characters", () => {
  let body: { detail: string } | undefined;
  const fetchImpl = ((_u: string, init: RequestInit) => {
    body = JSON.parse(String(init.body));
    return Promise.resolve(new Response(null, { status: 204 }));
  }) as unknown as typeof fetch;
  createTracer({ service: "shop", endpoint: "http://x", fetchImpl })({ ...ev, detail: "a".repeat(4096) });
  assert.equal(body!.detail, "a".repeat(4096));
});

test("releases the response body", async () => {
  let cancelled = false;
  const res = { body: { cancel: () => { cancelled = true; return Promise.resolve(); } } };
  const fetchImpl = (() => Promise.resolve(res)) as unknown as typeof fetch;
  createTracer({ service: "shop", endpoint: "http://x", fetchImpl })(ev);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(cancelled, true);
});
