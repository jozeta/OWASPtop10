import { test } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createFetcher } from "../../targets/fetcher/src/server.ts";
import { createStatus, statusText } from "../../targets/fetcher/src/status.ts";
import { BusyError } from "../../targets/fetcher/src/curl.ts";
import { jobs } from "../../targets/fetcher/src/jobs.ts";
import { VARIANTS } from "../../targets/fetcher/src/variants/index.ts";
import type { FetchRequest, Registry } from "../../targets/fetcher/src/types.ts";

const seen: FetchRequest[] = [];
const registry: Registry = {
  probe: {
    vulnerable: async (req) => {
      seen.push(req);
      if (req.url === "http://busy.example/") throw new BusyError();
      if (req.url === "http://boom.example/") throw new Error("handler bug");
      return { kind: "refused", message: "ok", trace: [{ kind: "note", detail: `saw ${req.url}` }] };
    },
  },
};

async function start(clients: string[]): Promise<{ server: Server; base: string }> {
  const server = createFetcher({ registry, clients: new Set(clients) });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
const post = (base: string, path: string, body: string, type = "application/json") =>
  fetch(`${base}${path}`, { method: "POST", headers: { "content-type": type }, body });
const ok = JSON.stringify({ feature: "preview", url: "http://www.fjallgear.example/", customer: "anna" });

test("the registry holds the variants built so far, each with its three modes", () => {
  assert.deepEqual(Object.keys(VARIANTS), ["ssrf-link-preview", "ssrf-cloud-metadata", "ssrf-port-scan", "ssrf-blind-callback", "ssrf-ip-encoding", "ssrf-redirect", "ssrf-file-read", "ssrf-gopher-redis"]);
  for (const handlers of Object.values(VARIANTS)) assert.deepEqual(Object.keys(handlers).sort(), ["fixed", "naive", "vulnerable"]);
});

test("a client fetch reaches the mode's handler with variant and mode from the path", async () => {
  const { server, base } = await start(["127.0.0.1"]);
  try {
    seen.length = 0;
    const r = await post(base, "/v/probe/vulnerable/fetch", ok);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { kind: "refused", message: "ok", trace: [{ kind: "note", detail: "saw http://www.fjallgear.example/" }] });
    assert.deepEqual(seen, [{ variant: "probe", mode: "vulnerable", feature: "preview", url: "http://www.fjallgear.example/", customer: "anna" }]);
  } finally {
    server.close();
  }
});

test("only FETCHER_CLIENTS may call: anyone else gets 403 before the body is read", async () => {
  const { server, base } = await start(["10.69.0.12"]);
  try {
    seen.length = 0;
    const r = await post(base, "/v/probe/vulnerable/fetch", ok);
    assert.equal(r.status, 403);
    assert.equal(seen.length, 0);
    // /healthz answers anyone.
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
  } finally {
    server.close();
  }
});

test("POST /job/<id> hands a finished import's trace lines to the portal once; unknown ids, other methods and other callers get nothing", async () => {
  const { server, base } = await start(["127.0.0.1"]);
  const id = jobs.start(async () => [{ kind: "fetch", detail: "curl GET http://198.51.100.20:8000/oob/vulnerable/x → 200" }]);
  try {
    const r = await fetch(`${base}/job/${id}`, { method: "POST" });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { trace: [{ kind: "fetch", detail: "curl GET http://198.51.100.20:8000/oob/vulnerable/x → 200" }] });
    assert.equal((await fetch(`${base}/job/${id}`, { method: "POST" })).status, 404, "taken");
    assert.equal((await fetch(`${base}/job/${id}`)).status, 404, "GET");
    assert.equal((await fetch(`${base}/job/not-an-id`, { method: "POST" })).status, 404);
  } finally {
    server.close();
  }
  const other = await start(["10.69.0.12"]);
  const id2 = jobs.start(async () => []);
  try {
    assert.equal((await fetch(`${other.base}/job/${id2}`, { method: "POST" })).status, 403, "only the portal");
  } finally {
    other.server.close();
  }
});

test("an unknown variant or mode is a 404", async () => {
  const { server, base } = await start(["127.0.0.1"]);
  try {
    for (const path of ["/v/nope/vulnerable/fetch", "/v/probe/fixed/fetch", "/v/probe/admin/fetch", "/v/probe/vulnerable/other", "/v/__proto__/vulnerable/fetch", "/v/constructor/vulnerable/fetch", "/"]) {
      assert.equal((await post(base, path, ok)).status, 404, path);
    }
    assert.equal((await fetch(`${base}/v/probe/vulnerable/fetch`)).status, 404, "GET");
  } finally {
    server.close();
  }
});

test("the body is JSON of at most 4 KB with exactly the expected fields", async () => {
  const { server, base } = await start(["127.0.0.1"]);
  try {
    const big = JSON.stringify({ feature: "preview", url: "http://a.example/", customer: "x".repeat(5000) });
    assert.equal((await post(base, "/v/probe/vulnerable/fetch", big)).status, 413);
    assert.equal((await post(base, "/v/probe/vulnerable/fetch", "{not json")).status, 400);
    assert.equal((await post(base, "/v/probe/vulnerable/fetch", ok, "text/plain")).status, 415);
    for (const bad of [
      { feature: "shell", url: "http://a.example/", customer: "anna" },
      { feature: "preview", url: 7, customer: "anna" },
      { feature: "preview", url: "http://a.example/" },
      { feature: "preview", url: "http://a.example/", customer: "" },
      { feature: "preview", url: "http://a.example/", customer: "anna", variant: "other" },
      ["preview"],
      null,
    ]) {
      assert.equal((await post(base, "/v/probe/vulnerable/fetch", JSON.stringify(bad))).status, 400, JSON.stringify(bad));
    }
  } finally {
    server.close();
  }
});

test("a URL over 2048 characters or with a control character is refused in every mode, before the handler", async () => {
  const { server, base } = await start(["127.0.0.1"]);
  try {
    seen.length = 0;
    for (const url of [`http://a.example/${"a".repeat(2048)}`, "http://a.example/\r\nX: y", "http://a.example/\u0000", "http://a.example/\u007f", "http://a.example/\u0085", ""]) {
      const r = await post(base, "/v/probe/vulnerable/fetch", JSON.stringify({ feature: "preview", url, customer: "anna" }));
      assert.equal(r.status, 200, JSON.stringify(url));
      const body = (await r.json()) as { kind: string; trace: { kind: string }[] };
      assert.equal(body.kind, "refused");
      assert.equal(body.trace[0]?.kind, "note");
    }
    assert.equal(seen.length, 0, "no handler ran");
    // Exactly 2048 is allowed.
    const at = `http://a.example/${"a".repeat(2048 - "http://a.example/".length)}`;
    assert.equal(at.length, 2048);
    await post(base, "/v/probe/vulnerable/fetch", JSON.stringify({ feature: "preview", url: at, customer: "anna" }));
    assert.equal(seen.length, 1);
  } finally {
    server.close();
  }
});

test("a full queue is a 503 busy, and a handler error a 500 without details", async () => {
  const { server, base } = await start(["127.0.0.1"]);
  try {
    const busy = await post(base, "/v/probe/vulnerable/fetch", JSON.stringify({ feature: "preview", url: "http://busy.example/", customer: "anna" }));
    assert.equal(busy.status, 503);
    assert.deepEqual(await busy.json(), { error: "busy" });
    const boom = await post(base, "/v/probe/vulnerable/fetch", JSON.stringify({ feature: "preview", url: "http://boom.example/", customer: "anna" }));
    assert.equal(boom.status, 500);
    assert.doesNotMatch(await boom.text(), /handler bug/);
  } finally {
    server.close();
  }
});

test("the status page shows the worker's configuration, at /internal/status only", async () => {
  const env = { CACHE_URL: "redis://cache.nordvik.internal:6379", LEDGERLY_API_KEY: "DEMO-LEDGERLY-API-KEY-NOT-REAL" }; // secret-scan:allow
  assert.equal(
    statusText(env),
    "Nordvik fetch worker · status · queue 0 · cache cache.nordvik.internal:6379 · Ledgerly key DEMO-LEDGERLY-API-KEY-NOT-REAL", // secret-scan:allow
  );
  const server = createStatus(env);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const r = await fetch(`${base}/internal/status`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type") ?? "", /^text\/plain/);
    assert.equal(await r.text(), statusText(env));
    assert.equal((await fetch(`${base}/`)).status, 404);
    assert.equal((await fetch(`${base}/internal/status`, { method: "POST" })).status, 404);
  } finally {
    server.close();
  }
});

test("the Ledgerly key is required at start-up", async () => {
  const { requireLedgerlyKey } = await import("../../targets/fetcher/src/server.ts");
  assert.equal(requireLedgerlyKey({ LEDGERLY_API_KEY: "DEMO-LEDGERLY-API-KEY-NOT-REAL" }), null); // secret-scan:allow
  for (const env of [{}, { LEDGERLY_API_KEY: "" }, { LEDGERLY_API_KEY: "   " }]) {
    assert.match(requireLedgerlyKey(env) ?? "", /LEDGERLY_API_KEY/);
  }
});
