import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, pbkdf2Sync } from "node:crypto";
import { scheme as vulnerable } from "../../targets/shop/src/variants/sha1-static-salt/vulnerable.ts";
import { scheme as naive } from "../../targets/shop/src/variants/sha1-static-salt/naive.ts";
import { scheme as fixed } from "../../targets/shop/src/variants/sha1-static-salt/fixed.ts";
import { scheme as md5Fixed } from "../../targets/shop/src/variants/md5-unsalted/fixed.ts";

// A02 sha1-static-salt: the three modes' password schemes (R4, R6, R8).
const PASSWORD = "fika-at-three-4"; // secret-scan:allow
const sha1 = (s: string) => createHash("sha1").update(s).digest("hex");

test("vulnerable stores sha1('nordvik' + password): the same for the same password, and verifies it", async () => {
  assert.equal(await vulnerable.hash(PASSWORD), sha1(`nordvik${PASSWORD}`));
  assert.equal(await vulnerable.hash(PASSWORD), await vulnerable.hash(PASSWORD));
  assert.equal(await vulnerable.verify(PASSWORD, sha1(`nordvik${PASSWORD}`)), true);
  assert.equal(await vulnerable.verify("wrong", sha1(`nordvik${PASSWORD}`)), false);
  assert.equal(await vulnerable.verify(PASSWORD, sha1(PASSWORD)), false);
});

test("naive stores pbkdf2_sha1$1000$nordvik$<40 hex>, the same salt for everyone, and verifies it", async () => {
  const a = await naive.hash(PASSWORD);
  assert.match(a, /^pbkdf2_sha1\$1000\$nordvik\$[0-9a-f]{40}$/);
  assert.equal(a, await naive.hash(PASSWORD));
  assert.equal(a.split("$")[3], pbkdf2Sync(PASSWORD, "nordvik", 1000, 20, "sha1").toString("hex"));
  assert.equal(await naive.verify(PASSWORD, a), true);
  assert.equal(await naive.verify("wrong", a), false);
  assert.equal(await naive.verify(PASSWORD, "not-a-hash"), false);
  assert.equal(await naive.verify(PASSWORD, sha1(`nordvik${PASSWORD}`)), false);
});

test("fixed is peppered argon2id (m=19456,t=2,p=1), a distinct PHC string each time, with the pepper shared with md5-unsalted's Fixed", async () => {
  const a = await fixed.hash(PASSWORD);
  assert.match(a, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
  assert.notEqual(a, await fixed.hash(PASSWORD));
  assert.equal(await fixed.verify(PASSWORD, a), true);
  assert.equal(await fixed.verify("wrong", a), false);
  assert.equal(await fixed.verify(PASSWORD, sha1(`nordvik${PASSWORD}`)), false);
  assert.equal(await fixed.verify(PASSWORD, "$argon2id$garbage"), false);
  assert.equal(await md5Fixed.verify(PASSWORD, a), true);
});
