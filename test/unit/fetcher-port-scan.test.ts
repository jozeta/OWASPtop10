import { test } from "node:test";
import assert from "node:assert/strict";
import { fixed } from "../../targets/fetcher/src/variants/ssrf-port-scan/fixed.ts";
import { naive } from "../../targets/fetcher/src/variants/ssrf-port-scan/naive.ts";

// ssrf-port-scan's modes where no network is needed: Fixed refuses before any connection, with one text.
const REFUSAL = "Webhooks can only go to a registered integration (hooks.ledgerly.example).";
const req = (url: string) => ({ variant: "ssrf-port-scan", mode: "fixed" as const, feature: "webhook" as const, url, customer: "anna.berg" });

test("fixed: every refused endpoint gets the same refusal, without the endpoint in it", async () => {
  for (const url of ["http://10.69.0.20/", "http://10.69.0.21:6379/", "http://admin.nordvik.internal/", "http://hooks.ledgerly.example:8080/", "http://hooks.ledgerly.example@10.69.0.20/", "file:///etc/passwd", "gopher://10.69.0.21:6379/_x", "not a url", ""]) {
    const r = await fixed(req(url));
    assert.deepEqual([r.kind, r.kind === "refused" && r.message], ["refused", REFUSAL], url);
  }
});

test("naive: every failure is one message", async () => {
  const r = await naive({ ...req("http://127.0.0.1:1/"), mode: "naive" });
  assert.deepEqual([r.kind, r.kind === "webhook" && r.failed?.error], ["webhook", "We could not deliver the test event."]);
});
