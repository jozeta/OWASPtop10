import { test } from "node:test";
import assert from "node:assert/strict";
import { argon2Sync, createHash } from "node:crypto";
import type { PasswordScheme } from "../../targets/shop/src/a02/password-store.ts";
import { authenticateWith } from "../../targets/shop/src/variants/md5-unsalted/signin.ts";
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

test("fixed: a plain argon2id of the password with the row's salt does not match the tag (the pepper is in it)", async () => {
  const stored = await fixed.hash(PASSWORD);
  const [, , , , salt, tag] = stored.split("$");
  const plain = argon2Sync("argon2id", { message: Buffer.from(PASSWORD), nonce: Buffer.from(salt!, "base64"), parallelism: 1, tagLength: 32, memory: 19456, passes: 2 });
  assert.notEqual(plain.toString("base64").replace(/=+$/, ""), tag);
});

// authenticateWith: an unknown user is verified against a dummy hash, so the time does not tell who exists.
const fakeDb = (rows: unknown[]) => ({ execute: async () => [rows, []] }) as never;
const deps = { variant: "md5-unsalted", mode: "fixed" } as never;
const countingScheme = () => {
  const calls: Array<{ password: string; stored: string }> = [];
  const scheme: PasswordScheme = {
    hash: async (p) => `h(${p})`,
    verify: async (password, stored) => {
      calls.push({ password, stored });
      return stored === `h(${password})`;
    },
  };
  return { scheme, calls };
};

test("sign-in verifies against a dummy hash when the user is unknown, and answers the same as for a wrong password", async () => {
  const { scheme, calls } = countingScheme();
  const authenticate = authenticateWith(scheme);
  const unknown = await authenticate(fakeDb([]), { username: "no.such.user", password: "x" }, deps);
  assert.equal(calls.length, 1, "one verify ran for the unknown user");
  assert.match(calls[0]!.stored, /^h\(.+\)$/, "against a stored value, not nothing");
  const known = await authenticate(fakeDb([{ password_hash: "h(right)" }]), { username: "erik.lund", password: "wrong" }, deps);
  assert.equal(calls.length, 2);
  assert.deepEqual(unknown, known);
  assert.deepEqual(unknown, { kind: "denied" });
  // the dummy never lets anyone in, even with the dummy's own password
  const dummyPassword = calls[0]!.stored.slice(2, -1);
  assert.deepEqual(await authenticate(fakeDb([]), { username: "no.such.user", password: dummyPassword }, deps), { kind: "denied" });
});

// argon2id runs on the thread pool: the event loop keeps turning while a verify is pending.
for (const [name, load] of [
  ["md5-unsalted", () => import("../../targets/shop/src/variants/md5-unsalted/fixed.ts")],
  ["sha1-static-salt", () => import("../../targets/shop/src/variants/sha1-static-salt/fixed.ts")],
] as const) {
  test(`${name} fixed: two concurrent verifies and a hash do not block the event loop`, async () => {
    const { scheme } = await load();
    const stored = await scheme.hash(PASSWORD);
    let ticks = 0;
    const timer = setInterval(() => void ticks++, 1);
    try {
      const results = await Promise.all([scheme.verify(PASSWORD, stored), scheme.verify("wrong", stored), scheme.hash(PASSWORD)]);
      assert.deepEqual(results.slice(0, 2), [true, false]);
    } finally {
      clearInterval(timer);
    }
    assert.ok(ticks >= 5, `a timer fired ${ticks} times while the verifies were pending (a synchronous argon2 blocks it)`);
  });
}
