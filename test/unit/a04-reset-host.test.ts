import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Request } from "express";
import { PORTAL_ORIGIN } from "../../targets/portal/src/settings.ts";
import { linkOrigin as vulnerable } from "../../targets/portal/src/variants/reset-host-poisoning/vulnerable.ts";
import { linkOrigin as naive } from "../../targets/portal/src/variants/reset-host-poisoning/naive.ts";
import { linkOrigin as fixed } from "../../targets/portal/src/variants/reset-host-poisoning/fixed.ts";
import { strongTokens } from "../../targets/portal/src/variants/reset-host-poisoning/tokens.ts";
import { VARIANTS } from "../../targets/portal/src/variants/index.ts";

// A04 reset-host-poisoning (R10): A07's reset plumbing with a strong token; the mode decides only the origin the mail's
// link starts with. Vulnerable takes X-Forwarded-Host (else Host); Naive takes it when it starts with the portal's
// host (a user name before "@" passes); Fixed takes PORTAL_ORIGIN from configuration.

/** A request with these headers (lower-case names), as Express's req.get reads them. */
const req = (headers: Record<string, string>) => ({ get: (name: string) => headers[name.toLowerCase()] }) as unknown as Request;
const GATEWAY = { host: "127.0.0.1:8082" };
const DIRECT = { host: "10.68.0.12:3000" };

test("the portal's origin is the gateway's published port", () => {
  assert.equal(PORTAL_ORIGIN, "http://127.0.0.1:8082");
});

test("Vulnerable: the link starts wherever X-Forwarded-Host, else Host, says", () => {
  assert.equal(vulnerable(req({ ...DIRECT, "x-forwarded-host": "127.0.0.1:8091/oob/vulnerable" })), "http://127.0.0.1:8091/oob/vulnerable");
  assert.equal(vulnerable(req({ ...DIRECT, "x-forwarded-host": "127.0.0.1:8082@127.0.0.1:8091/oob/naive" })), "http://127.0.0.1:8082@127.0.0.1:8091/oob/naive");
  // Review Focus 4: through the gateway (Host 127.0.0.1:8082, no X-Forwarded-Host) the link is the portal's own.
  assert.equal(vulnerable(req(GATEWAY)), PORTAL_ORIGIN);
  // No Host at all (HTTP/1.0): the configured host, never "http://undefined".
  assert.equal(vulnerable(req({})), PORTAL_ORIGIN);
});

test("Naive: the header counts only when it starts with the portal's host, and the @ form does", () => {
  assert.equal(naive(req({ ...DIRECT, "x-forwarded-host": "127.0.0.1:8091/oob/naive" })), PORTAL_ORIGIN, "the plain attack is refused");
  assert.equal(naive(req({ ...DIRECT, "x-forwarded-host": "127.0.0.1:8082@127.0.0.1:8091/oob/naive" })), "http://127.0.0.1:8082@127.0.0.1:8091/oob/naive", "the bypass");
  assert.equal(naive(req(GATEWAY)), PORTAL_ORIGIN);
  assert.equal(naive(req(DIRECT)), PORTAL_ORIGIN, "the portal's nordvik address is not its host");
});

test("Fixed: configuration only, whatever the request says", () => {
  for (const headers of [GATEWAY, DIRECT, { ...DIRECT, "x-forwarded-host": "127.0.0.1:8091/oob/fixed" }, { ...DIRECT, "x-forwarded-host": "127.0.0.1:8082@127.0.0.1:8091/oob/fixed" }, { host: "127.0.0.1:8091" }]) {
    assert.equal(fixed(req(headers)), PORTAL_ORIGIN, JSON.stringify(headers));
  }
});

test("the token is A07 Fixed's strength in every mode: 32 random bytes, SHA-256 stored", () => {
  const a = strongTokens.issue("erik.lund");
  const b = strongTokens.issue("erik.lund");
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(a, b);
  assert.equal(strongTokens.store(a), createHash("sha256").update(a).digest("hex"));
  assert.equal(strongTokens.find(a), strongTokens.store(a));
});

test("the lesson is registered in all three modes, and the mode files differ only in linkOrigin", async () => {
  assert.deepEqual(Object.keys(VARIANTS["reset-host-poisoning"] ?? {}).sort(), ["fixed", "naive", "vulnerable"]);
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const src = await readFile(new URL(`../../targets/portal/src/variants/reset-host-poisoning/${mode}.ts`, import.meta.url), "utf8");
    assert.match(src, /resetLinkRouter\(deps, strongTokens, linkOrigin\)/, mode);
    if (mode !== "fixed") assert.match(src, /^\/\/ VULNERABLE ON PURPOSE: A04 reset-host-poisoning\n/, mode);
    else assert.doesNotMatch(src, /VULNERABLE ON PURPOSE/);
  }
});

test("A07's predictable-reset-token still mails PORTAL_ORIGIN: its modes pass no link origin", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    const src = await readFile(new URL(`../../targets/portal/src/variants/predictable-reset-token/${mode}.ts`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /linkOrigin|LinkOrigin/, mode);
  }
  const plumbing = await readFile(new URL("../../targets/portal/src/variants/predictable-reset-token/reset-link.ts", import.meta.url), "utf8");
  assert.match(plumbing, /linkOrigin: LinkOrigin = \(\) => PORTAL_ORIGIN/);
});
