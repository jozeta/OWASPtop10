import { test } from "node:test";
import assert from "node:assert/strict";
import { fixed } from "../../targets/fetcher/src/variants/ssrf-gopher-redis/fixed.ts";
import { naive } from "../../targets/fetcher/src/variants/ssrf-gopher-redis/naive.ts";

// ssrf-gopher-redis's modes where no network is needed: Naive's case-sensitive scheme list refuses the
// lower-case schemes before any connection, and Fixed refuses every scheme but http and https, whatever the case.
const REFUSAL = "Webhooks can only go to a registered integration (hooks.ledgerly.example).";
const CRLF = "%0D%0A";
const req = (url: string, mode: "naive" | "fixed") => ({ variant: "ssrf-gopher-redis", mode, feature: "webhook" as const, url, customer: "anna.berg" });

test("fixed: gopher:// and GOPHER:// get the one refusal, before any connection", async () => {
  for (const url of [`gopher://cache.nordvik.internal:6379/_GET%20ops%3Adeploy-token${CRLF}QUIT${CRLF}`, `GOPHER://cache.nordvik.internal:6379/_GET%20ops%3Adeploy-token${CRLF}QUIT${CRLF}`, "dict://10.69.0.21:6379/info", "file:///etc/passwd"]) {
    const r = await fixed(req(url, "fixed"));
    assert.deepEqual([r.kind, r.kind === "refused" && r.message], ["refused", REFUSAL], url);
    const scheme = new URL(url).protocol;
    assert.ok(r.trace.some((l) => l.detail.includes(`the scheme ${scheme} is not allowed`)), `the trace names the scheme ${scheme}: ${JSON.stringify(r.trace)}`);
  }
});

test("naive: the lower-case schemes of the list are refused with the one message", async () => {
  for (const url of ["gopher://cache.nordvik.internal:6379/_PING", "file:///etc/passwd", "dict://10.69.0.21:6379/info", "ftp://10.69.0.21/", "ldap://10.69.0.21/"]) {
    const r = await naive(req(url, "naive"));
    assert.deepEqual([r.kind, r.kind === "refused" && r.message], ["refused", "Webhooks must use http or https."], url);
  }
});
