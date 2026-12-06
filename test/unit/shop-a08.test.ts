// A08 on the shop: unsigned-cookie's three ProfileCookie codecs (R2). Each mode's `decode` on Anna's own cookie, a
// forged admin one, a truncated, a non-base64 and an oversized (over 4 KiB) value; Fixed's rotation (a k1 cookie still
// verifies while k2 signs). The pages and the use-cookie landing are the stack tier's (a08-unsigned-cookie.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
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
