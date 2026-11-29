import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import type { Claims, TokenScheme } from "../../targets/portal/src/a02/token-api.ts";
import { scheme as vulnerable } from "../../targets/portal/src/variants/jwt-weak-secret/vulnerable.ts";
import { scheme as naive } from "../../targets/portal/src/variants/jwt-weak-secret/naive.ts";
import { scheme as fixed, jwks } from "../../targets/portal/src/variants/jwt-weak-secret/fixed.ts";

// jwt-weak-secret: Vulnerable and Naive sign HS256 under a fixed, guessable secret (the diff between them is
// that one line); Fixed signs ES256 under a key pair made at start and publishes only the public half.

const NOW = Math.floor(Date.now() / 1000);
const CLAIMS: Claims = { sub: "anna.berg", role: "customer", iat: NOW, exp: NOW + 3600, iss: "nordvik-portal", aud: "nordvik-app" };
const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const hs256 = (secret: string, claims: object = CLAIMS) => {
  const data = `${part({ alg: "HS256", typ: "JWT" })}.${part(claims)}`;
  return `${data}.${createHmac("sha256", secret).update(data).digest("base64url")}`;
};
const verdict = (s: TokenScheme, token: string) => s.verify(token).catch(() => null);
const admin = { ...CLAIMS, sub: "admin", role: "admin" as const };

test("every mode issues a token its own verify accepts, with the R9 claims", async () => {
  for (const [name, s, alg] of [["vulnerable", vulnerable, "HS256"], ["naive", naive, "HS256"], ["fixed", fixed, "ES256"]] as const) {
    const token = await s.issue(CLAIMS);
    const header = JSON.parse(Buffer.from(token.split(".")[0]!, "base64url").toString()) as Record<string, unknown>;
    assert.deepEqual([header["alg"], header["typ"]], [alg, "JWT"], name);
    assert.deepEqual(await s.verify(token), CLAIMS, name);
  }
});

test("vulnerable signs with nordvik2021 and accepts a token anyone signs with it", async () => {
  assert.deepEqual(await vulnerable.verify(hs256("nordvik2021", admin)), admin);
  assert.equal(await verdict(vulnerable, hs256("your-256-bit-secret", admin)), null);
  assert.equal(await verdict(vulnerable, hs256("nordvik2022", admin)), null);
});

test("naive signs with your-256-bit-secret: the first secret is refused, the second accepted", async () => {
  assert.equal(await verdict(naive, hs256("nordvik2021", admin)), null);
  assert.deepEqual(await naive.verify(hs256("your-256-bit-secret", admin)), admin);
});

test("vulnerable and naive refuse an unsigned token, a changed claim and another algorithm", async () => {
  for (const [name, s, secret] of [["vulnerable", vulnerable, "nordvik2021"], ["naive", naive, "your-256-bit-secret"]] as const) {
    const [h, , sig] = hs256(secret).split(".");
    assert.equal(await verdict(s, `${h}.${part(admin)}.${sig}`), null, `${name}: claims changed`);
    assert.equal(await verdict(s, `${part({ alg: "none", typ: "JWT" })}.${part(admin)}.`), null, `${name}: none`);
    assert.equal(await verdict(s, `${part({ alg: "HS512", typ: "JWT" })}.${part(admin)}.${sig}`), null, `${name}: HS512`);
    assert.equal(await verdict(s, `${part({ alg: "constructor" })}.${part(admin)}.${sig}`), null, `${name}: constructor`);
    for (const junk of ["", "a.b", "a.b.c.d", "!!!.###.$$$", `${Buffer.from("not json").toString("base64url")}.${part(CLAIMS)}.`]) assert.equal(await verdict(s, junk), null, `${name}: ${junk}`);
  }
});

test("fixed refuses HS256 under either guessable secret, none, and a token signed with the JWKS text as a secret", async () => {
  const text = JSON.stringify(jwks);
  for (const t of [hs256("nordvik2021", admin), hs256("your-256-bit-secret", admin), hs256(text, admin), `${part({ alg: "none", typ: "JWT" })}.${part(admin)}.`]) {
    assert.equal(await verdict(fixed, t), null);
  }
});

test("fixed: a wrong issuer, audience, an expired token and an unknown role are refused", async () => {
  const issued = (claims: object) => fixed.issue(claims as Claims);
  assert.equal(await verdict(fixed, await issued({ ...CLAIMS, iss: "x" })), null, "issuer");
  assert.equal(await verdict(fixed, await issued({ ...CLAIMS, aud: "x" })), null, "audience");
  assert.equal(await verdict(fixed, await issued({ ...CLAIMS, exp: NOW - 10 })), null, "expired");
  assert.equal(await verdict(fixed, await issued({ ...CLAIMS, role: "root" })), null, "role");
});

test("fixed's JWKS is the public half only: one ES256 key with no private member", () => {
  assert.equal(jwks.keys.length, 1);
  const key = jwks.keys[0] as Record<string, unknown>;
  assert.deepEqual(Object.keys(key).sort(), ["alg", "crv", "kid", "kty", "use", "x", "y"]);
  assert.equal(key["alg"], "ES256");
  assert.equal(key["d"], undefined);
});

test("fixed's algorithms pin: an HS256 token signed with a real random secret, or with the public key's own bytes, is refused", async () => {
  const key = jwks.keys[0] as { x: string; y: string };
  const publicBytes = Buffer.concat([Buffer.from(key.x, "base64url"), Buffer.from(key.y, "base64url")]);
  assert.equal(await verdict(fixed, hs256(randomBytes(32).toString("hex"), admin)), null, "a random secret");
  assert.equal(await verdict(fixed, hs256(publicBytes.toString("latin1"), admin)), null, "the public key's coordinates");
});
