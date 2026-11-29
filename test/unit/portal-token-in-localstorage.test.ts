import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SignJWT } from "jose";
import { A02_VARIANTS } from "../../targets/portal/src/a02/index.ts";
import type { Claims } from "../../targets/portal/src/a02/token-api.ts";
import { appScheme } from "../../targets/portal/src/variants/token-in-localstorage/scheme.ts";
import { store as vulnerableStore } from "../../targets/portal/src/variants/token-in-localstorage/vulnerable.ts";
import { store as naiveStore } from "../../targets/portal/src/variants/token-in-localstorage/naive.ts";
import { store as fixedStore } from "../../targets/portal/src/variants/token-in-localstorage/fixed.ts";

// token-in-localstorage: the three modes differ in where the app keeps its token (localStorage, sessionStorage,
// an HttpOnly cookie); the token itself is the same HS256 JWT under a key made at start, in every mode.

const NOW = Math.floor(Date.now() / 1000);
const CLAIMS: Claims = { sub: "erik.lund", role: "customer", iat: NOW, exp: NOW + 3600, iss: "nordvik-portal", aud: "nordvik-app" };
const read = (m: string) => readFileSync(new URL(`../../targets/portal/src/variants/token-in-localstorage/${m}.ts`, import.meta.url), "utf8");

test("the three modes are registered", () => {
  assert.deepEqual(Object.keys(A02_VARIANTS["token-in-localstorage"] ?? {}).sort(), ["fixed", "naive", "vulnerable"]);
});

test("each mode keeps the token where the lesson says", () => {
  assert.deepEqual([vulnerableStore, naiveStore, fixedStore], ["local", "session", "cookie"]);
  assert.ok(read("fixed").includes("tokenApi(deps, appScheme(), { cookie: true })"), "only Fixed turns the cookie flow on");
  for (const m of ["vulnerable", "naive"]) assert.ok(!read(m).includes("cookie: true"), m);
});

test("a scheme issues a token its own verify accepts, with the R9 claims; a scheme of another mode refuses it", async () => {
  const [a, b] = [appScheme(), appScheme()];
  const token = await a.issue(CLAIMS);
  assert.equal(JSON.parse(Buffer.from(token.split(".")[0]!, "base64url").toString()).alg, "HS256");
  assert.deepEqual(await a.verify(token), CLAIMS);
  await assert.rejects(() => b.verify(token), "one random key per mode");
});

test("verify refuses alg none, a wrong key, an expired token and junk", async () => {
  const s = appScheme();
  const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const none = `${part({ alg: "none", typ: "JWT" })}.${part(CLAIMS)}.`;
  const wrongKey = await new SignJWT({ ...CLAIMS }).setProtectedHeader({ alg: "HS256" }).sign(new Uint8Array(32));
  const expired = await s.issue({ ...CLAIMS, exp: NOW - 10 });
  for (const t of [none, wrongKey, expired, "a.b.c", "null", ""]) await assert.rejects(() => s.verify(t), t);
});

test("the modes are marked: Vulnerable and Naive are vulnerable on purpose, Fixed is clean", () => {
  for (const m of ["vulnerable", "naive"]) assert.match(read(m), /^\/\/ VULNERABLE ON PURPOSE: A02 token-in-localstorage\n/, m);
  assert.doesNotMatch(read("fixed"), /VULNERABLE ON PURPOSE|nosemgrep/);
});

test("the console sends no cookies with a pasted token", () => {
  const js = readFileSync(new URL("../../targets/portal/src/public/a02/try-it.js", import.meta.url), "utf8");
  assert.ok(js.includes('credentials: t ? "omit" : "same-origin"'), "the console call omits credentials when the field holds a token");
});
