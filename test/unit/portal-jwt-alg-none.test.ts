import { test } from "node:test";
import assert from "node:assert/strict";
import type { Claims, TokenScheme } from "../../targets/portal/src/a02/token-api.ts";
import { scheme as vulnerable } from "../../targets/portal/src/variants/jwt-alg-none/vulnerable.ts";
import { scheme as naive } from "../../targets/portal/src/variants/jwt-alg-none/naive.ts";
import { scheme as fixed } from "../../targets/portal/src/variants/jwt-alg-none/fixed.ts";

// jwt-alg-none: the three TokenSchemes. Vulnerable lets the header pick the verifier ("none" is one), Naive
// refuses the exact word "none" but lower-cases the rest, Fixed is jose with an explicit algorithms list.

const NOW = Math.floor(Date.now() / 1000);
const CLAIMS: Claims = { sub: "erik.lund", role: "customer", iat: NOW, exp: NOW + 3600, iss: "nordvik-portal", aud: "nordvik-app" };
const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const unsigned = (alg: string, claims: object = CLAIMS) => `${part({ alg, typ: "JWT" })}.${part(claims)}.`;
const MODES: Array<[string, TokenScheme]> = [["vulnerable", vulnerable], ["naive", naive], ["fixed", fixed]];
/** What verify answers, a throw counting as a refusal (the token API turns both into the same 401). */
const verdict = (s: TokenScheme, token: string) => s.verify(token).catch(() => null);

test("every mode issues an HS256 token that its own verify accepts, with the R9 claims", async () => {
  for (const [name, s] of MODES) {
    const token = await s.issue(CLAIMS);
    const [h, p, sig] = token.split(".");
    assert.deepEqual(JSON.parse(Buffer.from(h!, "base64url").toString()), { alg: "HS256", typ: "JWT" }, name);
    assert.deepEqual(JSON.parse(Buffer.from(p!, "base64url").toString()), CLAIMS, name);
    assert.ok(sig && sig.length > 20, `${name}: signed`);
    assert.deepEqual(await s.verify(token), CLAIMS, name);
  }
});

test("the keys are separate: a token of one mode is refused by the others", async () => {
  for (const [a, sa] of MODES) {
    const token = await sa.issue(CLAIMS);
    for (const [b, sb] of MODES) if (a !== b) assert.equal(await verdict(sb, token), null, `${a} -> ${b}`);
  }
});

test("a token with a changed claim or a wrong signature is refused in every mode", async () => {
  for (const [name, s] of MODES) {
    const [h, , sig] = (await s.issue(CLAIMS)).split(".");
    assert.equal(await verdict(s, `${h}.${part({ ...CLAIMS, sub: "anna.berg" })}.${sig}`), null, `${name}: claims changed`);
    assert.equal(await verdict(s, `${h}.${part(CLAIMS)}.${"A".repeat(43)}`), null, `${name}: wrong signature`);
  }
});

test("vulnerable: alg none, with no signature, is accepted", async () => {
  assert.deepEqual(await vulnerable.verify(unsigned("none")), CLAIMS);
});

test("vulnerable: an unknown algorithm, an inherited property name and a non-string alg are refused", async () => {
  for (const alg of ["None", "NONE", "HS512", "RS256", "constructor", "__proto__", "toString"]) assert.equal(await verdict(vulnerable, unsigned(alg)), null, alg);
  assert.equal(await verdict(vulnerable, `${part({ alg: 5 })}.${part(CLAIMS)}.`), null);
});

test("naive: none is refused, None and NONE are accepted", async () => {
  assert.equal(await verdict(naive, unsigned("none")), null);
  assert.deepEqual(await naive.verify(unsigned("None")), CLAIMS);
  assert.deepEqual(await naive.verify(unsigned("NONE")), CLAIMS);
  assert.equal(await verdict(naive, unsigned("none ")), null, "only a case change");
  assert.equal(await verdict(naive, unsigned("constructor")), null);
  assert.equal(await verdict(naive, `${part({ alg: 5 })}.${part(CLAIMS)}.`), null);
});

test("fixed: none in any case is refused, and so are a wrong issuer or audience, an expired token, none without exp and an unknown role", async () => {
  for (const alg of ["none", "None", "NONE"]) assert.equal(await verdict(fixed, unsigned(alg)), null, alg);
  // A token this mode really signed (it issues whatever claims it is given), so only the claims differ.
  const issued = (claims: object) => fixed.issue(claims as Claims);
  assert.equal(await verdict(fixed, await issued({ ...CLAIMS, iss: "someone-else" })), null, "issuer");
  assert.equal(await verdict(fixed, await issued({ ...CLAIMS, aud: "other-app" })), null, "audience");
  assert.equal(await verdict(fixed, await issued({ ...CLAIMS, exp: NOW - 10 })), null, "expired");
  const noExp: Partial<Claims> = { ...CLAIMS };
  delete noExp.exp;
  assert.equal(await verdict(fixed, await issued(noExp)), null, "no exp");
  assert.equal(await verdict(fixed, await issued({ ...CLAIMS, role: "root" })), null, "unknown role");
});

test("junk is refused in every mode, never accepted", async () => {
  const junk = ["", "a.b", "a.b.c.d", "!!!.###.$$$", `${Buffer.from("not json").toString("base64url")}.${part(CLAIMS)}.`, `${part([1])}.${part(CLAIMS)}.`, `${part({ alg: "none" })}.${Buffer.from("[1]").toString("base64url")}.`];
  for (const [name, s] of MODES) for (const j of junk) assert.equal(await verdict(s, j), null, `${name}: ${j.slice(0, 20)}`);
});
