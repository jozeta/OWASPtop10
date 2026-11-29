import { test } from "node:test";
import assert from "node:assert/strict";
import { curlLine, networkOf, pinnedLine } from "../../targets/fetcher/src/trace-line.ts";
import type { CurlResult } from "../../targets/fetcher/src/curl.ts";

const ok = (o: Partial<CurlResult>): CurlResult => ({ ok: true, body: Buffer.alloc(0), ms: 0, redirects: 0, ...o });

test("networkOf names the worker's networks and nothing else", () => {
  assert.equal(networkOf("10.69.0.20"), "backend");
  assert.equal(networkOf("169.254.169.254"), "imds");
  assert.equal(networkOf("198.51.100.80"), "internet");
  assert.equal(networkOf("127.0.0.1"), "the worker itself");
  assert.equal(networkOf("10.68.0.12"), undefined);
  assert.equal(networkOf("10.69.1.1"), undefined);
  assert.equal(networkOf("not an address"), undefined);
});

test("a backend fetch names the address, its port and the network", () => {
  const r = ok({ status: 200, contentType: "text/html; charset=utf-8", remoteIp: "10.69.0.20", remotePort: 80, body: Buffer.alloc(2150), ms: 4 });
  assert.deepEqual(curlLine("GET", "http://admin.nordvik.internal/", r), {
    kind: "fetch",
    detail: "fetch worker → 10.69.0.20:80 (backend): curl GET http://admin.nordvik.internal/ → 200 text/html, 2.1 KB, 4 ms",
  });
});

test("a redirect shows its count and where it ended", () => {
  const url = `http://www.fjallgear.example/out?url=${"x".repeat(130)}`;
  const r = ok({ status: 200, contentType: "text/plain", remoteIp: "169.254.169.254", remotePort: 80, body: Buffer.alloc(87), ms: 12, redirects: 1, effectiveUrl: "http://169.254.169.254/latest/meta-data/" });
  assert.equal(
    curlLine("GET", url, r).detail,
    `fetch worker → 169.254.169.254:80 (imds): curl GET ${url.slice(0, 120)}… → 1 redirect → http://169.254.169.254/latest/meta-data/ → 200 text/plain, 87 bytes, 12 ms`,
  );
  const two = ok({ status: 200, redirects: 2, effectiveUrl: "http://b.example/", remoteIp: "198.51.100.80", remotePort: 80 });
  assert.match(curlLine("GET", "http://a.example/", two).detail, /→ 2 redirects → http:\/\/b\.example\/ → 200/);
});

test("carrying names what the request carried", () => {
  const r = ok({ status: 200, remoteIp: "198.51.100.20", remotePort: 8000, ms: 9 });
  assert.equal(
    curlLine("GET", "http://198.51.100.20:8000/oob/vulnerable/NV-2026-0042.pdf", r, { carrying: "the Ledgerly API key" }).detail,
    "fetch worker → 198.51.100.20:8000 (internet): curl GET http://198.51.100.20:8000/oob/vulnerable/NV-2026-0042.pdf with the Ledgerly API key → 200 unknown type, 0 bytes, 9 ms",
  );
});

test("a reply without an HTTP status says so; a file read says it is the worker's own", () => {
  const gopher = ok({ remoteIp: "10.69.0.21", remotePort: 6379, body: Buffer.alloc(41), ms: 3 });
  assert.equal(curlLine("POST", "gopher://cache.nordvik.internal:6379/_SCAN", gopher).detail, "fetch worker → 10.69.0.21:6379 (backend): curl POST gopher://cache.nordvik.internal:6379/_SCAN → no HTTP status, 41 bytes, 3 ms");
  const file = ok({ body: Buffer.alloc(1229), ms: 2 });
  assert.equal(curlLine("GET", "file:///etc/passwd", file).detail, "fetch worker (its own files): curl GET file:///etc/passwd → 1.2 KB, 2 ms");
});

test("a failure with no connection has no address", () => {
  const r: CurlResult = { ok: false, error: "could not connect", body: Buffer.alloc(0), ms: 3, redirects: 0 };
  assert.deepEqual(curlLine("POST", "http://10.69.0.21:6380/", r), { kind: "fetch", detail: "fetch worker: curl POST http://10.69.0.21:6380/ → could not connect, 3 ms" });
});

test("a pinned fetch names the address it connected to", () => {
  assert.deepEqual(pinnedLine("GET", "http://www.fjallgear.example/forum/winter-boots", "198.51.100.80", "200, 2.1 KB"), {
    kind: "fetch",
    detail: "fetch worker → 198.51.100.80:80 (internet): pinned GET http://www.fjallgear.example/forum/winter-boots → 200, 2.1 KB",
  });
  assert.match(pinnedLine("GET", "https://a.example/", "198.51.100.80", "timeout, 5 ms").detail, /^fetch worker → 198\.51\.100\.80:443 \(internet\): pinned GET https:\/\/a\.example\/ → timeout, 5 ms$/);
});
