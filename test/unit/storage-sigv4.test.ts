import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash, createHmac } from "node:crypto";
import { ACCOUNTS, verify } from "../../targets/services/src/storage/sigv4.ts";
import type { SignedRequest } from "../../targets/services/src/storage/sigv4.ts";

interface Recorded { name: string; method: string; url: string; headers: Record<string, string> }
const fixture = JSON.parse(readFileSync(new URL("../fixtures/storage-sigv4.json", import.meta.url), "utf8")) as { recordedAt: string; requests: Recorded[] };
const at = Date.parse(fixture.recordedAt);

const toRequest = (r: Recorded): SignedRequest => {
  const u = new URL(r.url, "http://storage:9000");
  return { method: r.method, path: u.pathname, query: u.searchParams, headers: { ...r.headers } };
};
const [ls, head, get] = fixture.requests.map(toRequest) as [SignedRequest, SignedRequest, SignedRequest];

test("the account registry holds the attacker's own account, and only it", () => {
  assert.deepEqual([...ACCOUNTS.entries()], [["DEMO-ATTACKER-ACCESS-KEY-NOT-REAL", { account: "210987654321", secret: "DEMO-ATTACKER-SECRET-KEY-NOT-REAL" }]]); // secret-scan:allow
});

test("every request the AWS CLI signed verifies as the attacker's account", () => {
  for (const r of fixture.requests) assert.deepEqual(verify(toRequest(r), ACCOUNTS, at), { kind: "aws", account: "210987654321" }, r.name);
  // Within the 15 minutes on either side.
  assert.deepEqual(verify(ls, ACCOUNTS, at + 14 * 60_000), { kind: "aws", account: "210987654321" });
  assert.deepEqual(verify(ls, ACCOUNTS, at - 14 * 60_000), { kind: "aws", account: "210987654321" });
});

test("no Authorization header is anonymous", () => {
  const { authorization: _a, ...headers } = ls.headers;
  void _a;
  assert.deepEqual(verify({ ...ls, headers }, ACCOUNTS, at), { kind: "anonymous" });
});

const flip = (s: string, i = s.length - 1): string => s.slice(0, i) + (s[i] === "a" ? "b" : "a") + s.slice(i + 1);

test("a changed byte in the path, the query or a signed header is invalid", () => {
  assert.equal(verify({ ...head, path: head.path.replace("wool", "wobl") }, ACCOUNTS, at), "invalid", "path");
  assert.equal(verify({ ...head, method: "GET" }, ACCOUNTS, at), "invalid", "method");
  const query = new URLSearchParams(ls.query);
  query.set("prefix", "labels/");
  assert.equal(verify({ ...ls, query }, ACCOUNTS, at), "invalid", "query value");
  const extra = new URLSearchParams(ls.query);
  extra.set("max-keys", "1");
  assert.equal(verify({ ...ls, query: extra }, ACCOUNTS, at), "invalid", "an added query parameter");
  assert.equal(verify({ ...get, headers: { ...get.headers, range: "bytes=0-65" } }, ACCOUNTS, at), "invalid", "range");
  assert.equal(verify({ ...get, headers: { ...get.headers, "if-match": '"abd"' } }, ACCOUNTS, at), "invalid", "if-match");
  assert.equal(verify({ ...ls, headers: { ...ls.headers, host: "storage:9001" } }, ACCOUNTS, at), "invalid", "host");
  assert.equal(verify({ ...ls, headers: { ...ls.headers, authorization: flip(ls.headers["authorization"]!) } }, ACCOUNTS, at), "invalid", "signature");
  // An unsigned header may change (as with any SigV4 server).
  assert.deepEqual(verify({ ...ls, headers: { ...ls.headers, "user-agent": "x" } }, ACCOUNTS, at), { kind: "aws", account: "210987654321" }, "unsigned user-agent");
});

test("a signed header that is missing, or a payload hash other than the two allowed, is invalid", () => {
  const { range: _r, ...noRange } = get.headers;
  void _r;
  assert.equal(verify({ ...get, headers: noRange }, ACCOUNTS, at), "invalid", "range signed but absent");
  // A body hash (a signed upload) is not a read: refused even when the signature were right.
  assert.equal(verify({ ...ls, headers: { ...ls.headers, "x-amz-content-sha256": "a".repeat(64) } }, ACCOUNTS, at), "invalid");
  const { "x-amz-content-sha256": _h, ...noHash } = ls.headers;
  void _h;
  assert.equal(verify({ ...ls, headers: noHash }, ACCOUNTS, at), "invalid", "no payload hash");
});

test("an unknown key is invalid", () => {
  const authorization = ls.headers["authorization"]!.replace("DEMO-ATTACKER-ACCESS-KEY-NOT-REAL", "DEMO-OTHER-ACCESS-KEY-NOT-REAL"); // secret-scan:allow
  assert.equal(verify({ ...ls, headers: { ...ls.headers, authorization } }, ACCOUNTS, at), "invalid");
});

test("a date 16 minutes away is invalid, and so is a scope whose date or service does not match", () => {
  assert.equal(verify(ls, ACCOUNTS, at + 16 * 60_000), "invalid", "16 minutes old");
  assert.equal(verify(ls, ACCOUNTS, at - 16 * 60_000), "invalid", "16 minutes ahead");
  const { "x-amz-date": _d, ...noDate } = ls.headers;
  void _d;
  assert.equal(verify({ ...ls, headers: noDate }, ACCOUNTS, at), "invalid", "no date");
  const otherDay = ls.headers["authorization"]!.replace("/20261201/", "/20261130/");
  assert.equal(verify({ ...ls, headers: { ...ls.headers, authorization: otherDay } }, ACCOUNTS, at), "invalid", "scope date");
  const otherService = ls.headers["authorization"]!.replace("/s3/", "/sts/");
  assert.equal(verify({ ...ls, headers: { ...ls.headers, authorization: otherService } }, ACCOUNTS, at), "invalid", "scope service");
});

test("a malformed Authorization header is invalid, never a crash", () => {
  for (const authorization of ["", "AWS4-HMAC-SHA256", "AWS AKIDEXAMPLE:sig", "AWS4-HMAC-SHA256 Credential=x, SignedHeaders=host, Signature=zz", `AWS4-HMAC-SHA256 Credential=DEMO-ATTACKER-ACCESS-KEY-NOT-REAL/20261201/eu-north-1/s3/aws4_request, SignedHeaders=x-amz-date, Signature=${"0".repeat(64)}`]) // secret-scan:allow
    assert.equal(verify({ ...ls, headers: { ...ls.headers, authorization } }, ACCOUNTS, at), "invalid", authorization);
});

// An independent SigV4 signer for `ls`'s three signed headers, so a test can sign a date of its own choosing.
const resign = (req: SignedRequest, amzDate: string): SignedRequest => {
  const h = (k: Buffer | string, d: string) => createHmac("sha256", k).update(d, "utf8").digest();
  const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const query = [...req.query.entries()].map(([k, v]) => `${enc(k)}=${enc(v)}`).sort().join("&");
  const headers: Record<string, string> = { ...req.headers, "x-amz-date": amzDate };
  const signed = "host;x-amz-content-sha256;x-amz-date";
  const lines = signed.split(";").map((k) => `${k}:${headers[k]}\n`).join("");
  const canonical = [req.method, req.path, query, lines, signed, headers["x-amz-content-sha256"]].join("\n");
  const scope = `${amzDate.slice(0, 8)}/eu-north-1/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, createHash("sha256").update(canonical, "utf8").digest("hex")].join("\n");
  const key = h(h(h(h("AWS4DEMO-ATTACKER-SECRET-KEY-NOT-REAL", amzDate.slice(0, 8)), "eu-north-1"), "s3"), "aws4_request"); // secret-scan:allow
  headers["authorization"] = `AWS4-HMAC-SHA256 Credential=DEMO-ATTACKER-ACCESS-KEY-NOT-REAL/${scope}, SignedHeaders=${signed}, Signature=${h(key, toSign).toString("hex")}`; // secret-scan:allow
  return { ...req, headers };
};

test("x-amz-date must be a real calendar time, written the one way it can be", () => {
  // The signer itself is right: the recorded date, signed again, verifies.
  assert.deepEqual(verify(resign(ls, "20261201T011426Z"), ACCOUNTS, at), { kind: "aws", account: "210987654321" });
  // 00:74:26 is 01:14:26 to Date.UTC, but no SigV4 client writes it: refused even with a correct signature.
  assert.equal(verify(resign(ls, "20261201T007426Z"), ACCOUNTS, at), "invalid", "minute 74");
  assert.equal(verify(resign(ls, "20261201T011460Z"), ACCOUNTS, at + 60_000), "invalid", "second 60");
});
