import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { scheme as vulnerable } from "../../targets/shop/src/variants/md5-unsalted/vulnerable.ts";
import { scheme as naive } from "../../targets/shop/src/variants/md5-unsalted/naive.ts";
import { pepperDigest, scheme as fixed } from "../../targets/shop/src/variants/md5-unsalted/fixed.ts";

// A02 md5-unsalted: the three modes' password schemes (R4, R6).
const PASSWORD = "fika-at-three-4"; // secret-scan:allow
const md5 = (s: string) => createHash("md5").update(s).digest("hex");

test("vulnerable stores md5(password), the same for the same password, and verifies it", async () => {
  assert.equal(await vulnerable.hash(PASSWORD), md5(PASSWORD));
  assert.equal(await vulnerable.hash(PASSWORD), await vulnerable.hash(PASSWORD));
  assert.equal(await vulnerable.verify(PASSWORD, md5(PASSWORD)), true);
  assert.equal(await vulnerable.verify("wrong", md5(PASSWORD)), false);
});

test("naive stores <16 hex salt>$md5(salt + password), a fresh salt each time", async () => {
  const a = await naive.hash(PASSWORD);
  const b = await naive.hash(PASSWORD);
  assert.match(a, /^[0-9a-f]{16}\$[0-9a-f]{32}$/);
  assert.notEqual(a, b);
  const [salt, hash] = a.split("$");
  assert.equal(hash, md5(salt + PASSWORD));
  assert.equal(await naive.verify(PASSWORD, a), true);
  assert.equal(await naive.verify("wrong", a), false);
  assert.equal(await naive.verify(PASSWORD, "not-a-hash"), false);
});

test("fixed stores a distinct argon2id PHC string (m=19456,t=2,p=1) over an HMAC with the pepper", async () => {
  const a = await fixed.hash(PASSWORD);
  const b = await fixed.hash(PASSWORD);
  assert.match(a, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
  assert.notEqual(a, b);
  assert.equal(await fixed.verify(PASSWORD, a), true);
  assert.equal(await fixed.verify("wrong", a), false);
  assert.equal(await fixed.verify(PASSWORD, "$argon2id$garbage"), false);
  assert.equal(await fixed.verify(PASSWORD, md5(PASSWORD)), false);
});

test("the pepper digest is a SHA-256 hex digest and does not change within a process", () => {
  assert.match(pepperDigest(), /^[0-9a-f]{64}$/);
  assert.equal(pepperDigest(), pepperDigest());
});
