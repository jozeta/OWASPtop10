// A08 unsigned-cookie: the shop's `nordvik_profile` cookie is the whole session, base64 of {"customer","role"}, and
// the back office trusts its role. Vulnerable reads the JSON as it is, so the attacker's own edit (cookie-json.py,
// use-cookie.py) opens "Back office · Orders". Naive appends an unkeyed SHA-256 of the base64: the plain edit is
// refused ("Please sign in again."), and the same edit with the hash recomputed opens it. Fixed appends a key id and
// an HMAC-SHA-256 only the server can make: both edits are refused, Anna's real cookie still opens her account, and a
// cookie signed with the previous key (k1) still verifies.
import { afterEach, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINS, a08Base, closeTraceCursors, compose, demoFences, getPage, inAttacker, postForm, replayUseCookie, resetA08Shop, restoreShopUsers, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";
import { UNSIGNED_COOKIE, UNSIGNED_COOKIE_AGAIN, UNSIGNED_COOKIE_NOTE, UNSIGNED_COOKIE_OFFICE, UNSIGNED_COOKIE_OPENS } from "./a08-payloads.ts";

const ID = "unsigned-cookie";
const LESSON = "A08/cookie-integrity/unsigned-role-cookie.md";
type Mode = "vulnerable" | "naive" | "fixed";
const MODES: Mode[] = ["vulnerable", "naive", "fixed"];
const base = (mode: Mode) => a08Base(ID, mode);
const ANNA = { customer: "anna.berg", secret: "midsommar-pole-7" }; // secret-scan:allow
const ADMIN = { customer: "admin", secret: "nordvik-admin-demo-only" }; // secret-scan:allow
const COOKIE = "nordvik_profile";
const path = (mode: Mode) => `/v/${ID}/${mode}/`;
const signInCurl = (mode: Mode) => `curl -s -o /dev/null -D - -c ~/${ID}-${mode}.jar -d 'customer=anna.berg&secret=midsommar-pole-7' http://10.68.0.11:3000/v/${ID}/${mode}/login`;
/** Decodes the cookie the mode's sign-in kept in its jar: no fence holds a cookie's value. */
const decode = (mode: Mode) => `/opt/tools/cookie-json.py decode "$(/opt/tools/jar-cookie.py ~/${ID}-${mode}.jar ${COOKIE})"`;
const stash = (mode: Mode, sha = false) => `/opt/tools/use-cookie.py ${ID}/${mode} "$(/opt/tools/cookie-json.py encode '{"customer":"anna.berg","role":"admin"}'${sha ? " --sha256" : ""})"`;
const ANNA_NAIVE = `${UNSIGNED_COOKIE.anna}.48d13541381ea4b11b4b16cd9e4466d19a000a347194bd41d95029096fa78e64`;
const OFFICE = new RegExp(`<h1>${UNSIGNED_COOKIE_OFFICE}</h1>`);
const WELCOME_ANNA = /<h1>Welcome back, anna\.berg<\/h1>/;

before(restoreShopUsers);
beforeEach(resetA08Shop);
afterEach(closeTraceCursors);

const setCookieRe = (mode: Mode, value: string) => new RegExp(`^${COOKIE}=${value}; Path=${path(mode).replace(/\//g, "\\/")}; HttpOnly; SameSite=Lax$`);
const pair = (r: PageResult) => r.setCookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith(`${COOKIE}=`)) ?? "";

async function signIn(mode: Mode, who = ANNA): Promise<PageResult> {
  const r = await postForm(`${base(mode)}login`, who);
  assert.equal(r.status, 303, `${mode}: sign-in as ${who.customer}`);
  return r;
}

/** The attacker's lines; fails the test on a non-zero exit. */
async function attacker(...lines: string[]): Promise<string> {
  const r = await inAttacker(lines, 10_000);
  assert.equal(r.code, 0, r.stderr);
  return r.stdout;
}

/** Stashes the mode's forged cookie with the lesson's own fence and opens the use-cookie page as the Victim pane does. */
async function land(mode: Mode, sha: boolean): Promise<{ setCookies: string[]; landing: PageResult; final: PageResult }> {
  assert.match(await attacker(stash(mode, sha)), new RegExp(`^Stashed ${COOKIE} for ${ID}/${mode} \\(\\d+ chars\\)\\.`));
  const r = await replayUseCookie(ID, mode);
  assert.equal(r.status, 303, `${mode}: something is stashed`);
  assert.equal(r.location, `${base(mode)}admin`, `${mode}: the use-cookie page lands on the back office`);
  assert.match(r.setCookies[0] ?? "", setCookieRe(mode, sha ? UNSIGNED_COOKIE.forgedHashed : UNSIGNED_COOKIE.forged), `${mode}: the cookie on the mode's path`);
  const cookie = r.setCookies[0]!.split(";")[0]!;
  const final = r.landing.status === 303 ? await getPage(new URL(r.landing.location, base(mode)).href, cookie) : r.landing;
  return { setCookies: r.setCookies, landing: r.landing, final };
}

/** A refused cookie: the back office sends the browser to sign in, clears the cookie on the mode's path, and the sign-in page says so. */
function assertRefused(mode: Mode, landing: PageResult, final: PageResult): void {
  assert.equal(landing.status, 303, `${mode}: refused`);
  assert.equal(landing.location, `${path(mode)}login?again=1`, `${mode}: to the sign-in page`);
  assert.match(landing.setCookies[0] ?? "", new RegExp(`^${COOKIE}=; Path=${path(mode).replace(/\//g, "\\/")}; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax$`), `${mode}: the cookie cleared`);
  assert.equal(final.status, 200);
  assert.ok(final.text.includes(UNSIGNED_COOKIE_AGAIN), `${mode}: ${UNSIGNED_COOKIE_AGAIN}`);
  assert.match(final.text, /<h1>Sign in to your account<\/h1>/);
  assert.doesNotMatch(final.text, OFFICE);
}

test("the lesson's fences are the brief's: the sign-in curl, decode, the forged stash and the landing, per mode", async () => {
  assert.deepEqual(await demoFences(LESSON), [
    signInCurl("vulnerable"),
    decode("vulnerable"),
    stash("vulnerable"),
    signInCurl("naive"),
    decode("naive"),
    stash("naive"),
    stash("naive", true),
    signInCurl("fixed"),
    stash("fixed", true),
  ]);
  assert.deepEqual(await demoFences(LESSON, "attacker-web"), Array(4).fill(`phish/use-cookie-${ID}`));
  assert.deepEqual(await demoFences(LESSON, "victim"), []);
});

test("every cookie sits on the mode's base: the sign-in's, Vulnerable's and Naive's values are the lesson's, Fixed's is k2-signed, and Sign out clears it there", async () => {
  const want: Record<Mode, string> = { vulnerable: UNSIGNED_COOKIE.anna, naive: ANNA_NAIVE, fixed: `${UNSIGNED_COOKIE.anna.replace(/\+/g, "\\+")}\\.k2\\.[0-9a-f]{64}` };
  for (const mode of MODES) {
    const r = await signIn(mode);
    assert.equal(r.location, "account", mode);
    assert.equal(r.setCookies.length, 1, mode);
    assert.match(r.setCookies[0]!, setCookieRe(mode, want[mode]), mode);
    const account = await getPage(`${base(mode)}account`, pair(r));
    assert.equal(account.status, 200, mode);
    assert.match(account.text, WELCOME_ANNA, mode);
    const out = await postForm(`${base(mode)}logout`, {}, pair(r));
    assert.equal(out.status, 303, mode);
    assert.equal(out.location, "login", mode);
    assert.match(out.setCookies[0] ?? "", new RegExp(`^${COOKIE}=; Path=${path(mode).replace(/\//g, "\\/")}; Expires=`), mode);
  }
});

test("every mode: no cookie goes to sign in without a notice; a customer's real cookie is sent from the back office to the account; the admin's real cookie opens the back office", async () => {
  for (const mode of MODES) {
    const none = await getPage(`${base(mode)}admin`);
    assert.deepEqual([none.status, none.location, none.setCookies], [303, `${path(mode)}login`, []], mode);
    const login = await getPage(`${base(mode)}login`);
    assert.ok(!login.text.includes(UNSIGNED_COOKIE_AGAIN), `${mode}: no notice on a plain sign-in page`);
    const anna = pair(await signIn(mode));
    const office = await getPage(`${base(mode)}admin`, anna);
    assert.deepEqual([office.status, office.location], [303, `${path(mode)}account`], mode);
    const admin = await signIn(mode, ADMIN);
    assert.equal(admin.location, "admin", mode);
    const page = await getPage(`${base(mode)}admin`, pair(admin));
    assert.equal(page.status, 200, mode);
    assert.match(page.text, OFFICE, mode);
    assert.match(page.text, /erik\.lund@nordvik\.example/, `${mode}: every customer's orders`);
  }
});

test("vulnerable: the curl shows Anna's cookie, decode reads her JSON, and the forged admin cookie opens Back office · Orders", async () => {
  const headers = await attacker(signInCurl("vulnerable"));
  assert.match(headers, /^HTTP\/1\.1 303 See Other\r?$/m);
  assert.match(headers, new RegExp(`^Set-Cookie: ${COOKIE}=${UNSIGNED_COOKIE.anna}; Path=/v/${ID}/vulnerable/; HttpOnly; SameSite=Lax\\r?$`, "m"));
  assert.equal((await attacker(decode("vulnerable"))).trim(), '{"customer":"anna.berg","role":"customer"}');
  const trace = await traceCursor(ID, "shop", "vulnerable");
  const { landing } = await land("vulnerable", false);
  assert.equal(landing.status, 200);
  assert.match(landing.text, OFFICE);
  assert.match(landing.text, /<span class="greeting">Signed in as anna\.berg<\/span><span class="role">admin<\/span>/);
  assert.match(landing.text, /erik\.lund@nordvik\.example/);
  const seen = await trace.next((e) => e["mode"] === "vulnerable" && e["kind"] === "session");
  assert.equal(seen["detail"], "back office: anna.berg, role admin from the cookie");
});

test("naive: decode shows the hash part; the plain forged cookie is refused (Please sign in again.), the one with the SHA-256 recomputed opens the back office", async () => {
  const headers = await attacker(signInCurl("naive"));
  assert.match(headers, new RegExp(`^Set-Cookie: ${COOKIE}=${ANNA_NAIVE}; Path=/v/${ID}/naive/; HttpOnly; SameSite=Lax\\r?$`, "m"));
  assert.equal((await attacker(decode("naive"))).trim(), '{"customer":"anna.berg","role":"customer"}\nhash: 48d13541381ea4b11b4b16cd9e4466d19a000a347194bd41d95029096fa78e64 (SHA-256 of the base64 part, no key)');
  const trace = await traceCursor(ID, "shop", "naive");
  const plain = await land("naive", false);
  assertRefused("naive", plain.landing, plain.final);
  const note = await trace.next((e) => e["mode"] === "naive" && e["kind"] === "note");
  assert.equal(note["detail"], UNSIGNED_COOKIE_NOTE);
  const hashed = await land("naive", true);
  assert.equal(hashed.landing.status, 200);
  assert.match(hashed.landing.text, OFFICE);
  assert.match(hashed.landing.text, /<span class="greeting">Signed in as anna\.berg<\/span><span class="role">admin<\/span>/);
});

test("fixed: the curl shows .k2.; both forged cookies are refused with a note; Anna's real cookie still opens her account", async () => {
  const headers = await attacker(signInCurl("fixed"));
  assert.match(headers, new RegExp(`^Set-Cookie: ${COOKIE}=${UNSIGNED_COOKIE.anna}\\.k2\\.[0-9a-f]{64}; Path=/v/${ID}/fixed/; HttpOnly; SameSite=Lax\\r?$`, "m"));
  for (const sha of [false, true]) {
    const trace = await traceCursor(ID, "shop", "fixed");
    const r = await land("fixed", sha);
    assertRefused("fixed", r.landing, r.final);
    const note = await trace.next((e) => e["mode"] === "fixed" && e["kind"] === "note");
    assert.equal(note["detail"], UNSIGNED_COOKIE_NOTE, `sha256: ${sha}`);
  }
  const anna = pair(await signIn("fixed"));
  assert.match((await getPage(`${base("fixed")}account`, anna)).text, WELCOME_ANNA);
});

test("fixed: a cookie signed with k1 still verifies while k2 signs; the hook answers loopback only", async () => {
  const hook = await compose("exec", "-T", "shop", "node", "-e", "fetch('http://127.0.0.1:3000/__test/a08/profile-k1').then(r=>r.text()).then(t=>console.log(t))");
  assert.equal(hook.code, 0, hook.stderr);
  const k1 = hook.stdout.trim();
  assert.match(k1, new RegExp(`^${UNSIGNED_COOKIE.anna}\\.k1\\.[0-9a-f]{64}$`));
  const account = await getPage(`${base("fixed")}account`, `${COOKIE}=${k1}`);
  assert.equal(account.status, 200);
  assert.match(account.text, WELCOME_ANNA);
  assert.equal((await getPage(`${base("fixed")}account`, `${COOKIE}=${k1.replace(".k1.", ".k2.")}`)).status, 303, "k1's MAC under k2's id");
  assert.equal((await getPage(`${ORIGINS.shop}/__test/a08/profile-k1`)).status, 404, "through the gateway");
  assert.equal((await attacker("curl -s -o /dev/null -w '%{http_code}' http://10.68.0.11:3000/__test/a08/profile-k1")).trim(), "404", "from the attacker box");
});

test("the payload table: each forged cookie opens the back office only where UNSIGNED_COOKIE_OPENS says", async () => {
  for (const mode of MODES) {
    for (const which of ["forged", "forgedHashed"] as const) {
      const r = await getPage(`${base(mode)}admin`, `${COOKIE}=${UNSIGNED_COOKIE[which]}`);
      if (UNSIGNED_COOKIE_OPENS[mode][which]) {
        assert.equal(r.status, 200, `${mode} ${which}`);
        assert.match(r.text, OFFICE, `${mode} ${which}`);
      } else {
        assert.equal(r.location, `${path(mode)}login?again=1`, `${mode} ${which}`);
      }
    }
  }
});

test("a cookie from one mode is refused under another mode's base", async () => {
  const fixed = pair(await signIn("fixed"));
  const naive = pair(await signIn("naive"));
  assert.equal((await getPage(`${base("naive")}account`, fixed)).location, `${path("naive")}login?again=1`, "Fixed's cookie on Naive");
  assert.equal((await getPage(`${base("fixed")}account`, naive)).location, `${path("fixed")}login?again=1`, "Naive's cookie on Fixed");
});
