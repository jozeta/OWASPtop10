import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ORIGINS, closeTraceCursors, demoFences, getPage, inAttacker, portalBase, portalSql, postForm, replayUseCookie, resetA07Portal, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

// session-logout: "Keep me signed in" sets a 30-day remember-me cookie next to the session cookie.
// Vulnerable's Sign out only deletes the cookies in the browser: the session stays open on the server,
// so a copy of the session cookie still works. Naive ends the session but leaves the remember-me token
// valid, so a copy of the whole jar signs straight back in. Fixed ends the session and revokes the
// token on the server: neither copy works. Anna's own copy of her cookies stands in for a stolen one.

const ID = "session-logout";
const LESSON = "A07/session-management/logout.md";
const ANNA = { customer: "anna.berg", secret: "midsommar-pole-7" }; // secret-scan:allow
const SESSION = "nordvik_portal_session";
const REMEMBER = "nordvik_portal_remember";
const WELCOME = "Welcome back, anna.berg";
const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];

const at = (mode: Mode, path: string) => `${portalBase(ID, mode)}/${path}`;
const cookieOf = (r: PageResult, name: string) => r.setCookies.find((c) => c.startsWith(`${name}=`));
const pairOf = (r: PageResult, name: string) => cookieOf(r, name)?.split(";")[0];
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const rememberRows = async (mode: Mode) => Number((await portalSql(`SELECT count(*) FROM remember_tokens WHERE scope = '${ID}/${mode}'`)).trim());

/** Anna signs in with "Keep me signed in": the session and the remember-me cookie pairs. */
async function signIn(mode: Mode, remember = true): Promise<{ session: string; remember: string; result: PageResult }> {
  const r = await postForm(at(mode, "login"), { ...ANNA, ...(remember ? { remember: "on" } : {}) });
  assert.equal(r.status, 303, r.text);
  assert.equal(r.location, "invoices");
  return { session: pairOf(r, SESSION)!, remember: pairOf(r, REMEMBER) ?? "", result: r };
}

/** Sign out with both cookies, as Anna's browser sends them. */
async function signOut(mode: Mode, cookies: string): Promise<PageResult> {
  const r = await postForm(at(mode, "logout"), {}, cookies);
  assert.equal(r.status, 303, r.text);
  assert.equal(r.location, "login");
  return r;
}

const invoices = (mode: Mode, cookie: string) => getPage(at(mode, "invoices"), cookie);
const welcomed = (r: PageResult) => r.status === 200 && r.text.includes(`<h1>${WELCOME}</h1>`);
const refused = (r: PageResult, mode: Mode) => r.status === 303 && r.location === `/v/${ID}/${mode}/login`;

/** The lesson's eleven attacker fences: per mode the sign-in (its jar is the thief's copy), Anna's Sign out, then what the thief hands to the attacker's page. */
async function fences(): Promise<Record<Mode, string[]>> {
  const f = await demoFences(LESSON);
  assert.equal(f.length, 11, f.join("\n"));
  const out = { vulnerable: f.slice(0, 3), naive: f.slice(3, 7), fixed: f.slice(7, 11) };
  for (const mode of MODES) {
    for (const fence of out[mode]) {
      assert.ok(fence.includes(`/v/${ID}/${mode}/`) || fence.includes(`portal-login.py ${ID}/${mode} `) || fence.endsWith(`use-cookie.py ${ID}/${mode}`), `${mode}: ${fence}`);
      for (const other of MODES) if (other !== mode) assert.ok(!fence.includes(`/${other}/`) && !fence.includes(`-${other}.jar`), `${mode}: ${fence}`);
    }
    assert.equal(out[mode][0], `/opt/tools/portal-login.py ${ID}/${mode} anna.berg ${ANNA.secret} --remember --jar ~/anna-${mode}.jar`);
    // Anna's browser signs out with the same cookies; the jar (the thief's copy) is only read (-b, no -c).
    assert.equal(out[mode][1], `curl -s -b ~/anna-${mode}.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\\n' -X POST http://portal:3000/v/${ID}/${mode}/logout`);
    // The copy's cookies go to the attacker's page one by one: the session, then (Naive and Fixed) the remember-me token.
    assert.equal(out[mode][2], `/opt/tools/jar-cookie.py ~/anna-${mode}.jar ${SESSION} | /opt/tools/use-cookie.py ${ID}/${mode}`);
    if (mode !== "vulnerable") assert.equal(out[mode][3], `/opt/tools/jar-cookie.py ~/anna-${mode}.jar ${REMEMBER} | /opt/tools/use-cookie.py ${ID}/${mode}`);
  }
  assert.deepEqual(await demoFences(LESSON, "attacker-web"), Array(5).fill(`phish/use-cookie-${ID}`));
  assert.equal((await demoFences(LESSON, "victim")).length, 0);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), [], "no opening link: the landing shows whose session it is");
  return out;
}

/** The Victim pane's side: the attacker's page sets the stashed cookies on the mode's path and lands on the invoices. */
async function land(mode: Mode, names: string[]): Promise<PageResult> {
  const r = await replayUseCookie(ID, mode);
  assert.equal(r.status, 303, `${mode}: something is stashed`);
  const set = r.setCookies.filter((c) => !c.includes("; Max-Age=0;"));
  assert.deepEqual(set.map((c) => c.split("=")[0]), names);
  for (const c of set) assert.match(c, new RegExp(`; Path=/v/${ID}/${mode}/; HttpOnly; SameSite=Lax$`));
  // Every cookie of the lesson it does not set is expired on the same path (a browser may still hold one).
  const gone = [SESSION, REMEMBER].filter((n) => !names.includes(n)).map((n) => `${n}=; Path=/v/${ID}/${mode}/; Max-Age=0; HttpOnly; SameSite=Lax`);
  assert.deepEqual(r.setCookies.filter((c) => c.includes("; Max-Age=0;")), gone);
  assert.equal(r.location, `${ORIGINS.portal}/v/${ID}/${mode}/invoices`);
  return r.landing;
}

/** Runs the sign-in and Sign out fences of a mode: both print the 303 and where it goes. */
async function signInAndOutInAttacker(mode: Mode, f: string[]): Promise<void> {
  const login = await inAttacker([`rm -f ~/anna-${mode}.jar`, f[0]!]);
  assert.equal(login.code, 0, login.stdout + login.stderr);
  // Whose session, and both cookies in the thief's copy, on one line.
  assert.equal(login.stdout.trim(), `anna.berg: 303 -> /v/${ID}/${mode}/invoices  (~/anna-${mode}.jar: ${SESSION},${REMEMBER})`);
  const logout = await inAttacker([f[1]!]);
  assert.equal(logout.code, 0, logout.stdout + logout.stderr);
  assert.equal(logout.stdout.trim(), `303 -> http://portal:3000/v/${ID}/${mode}/login`);
}

beforeEach(resetA07Portal);
// Leave no remember-me rows behind: portal-app.test.ts expects the A07 tables empty.
after(resetA07Portal);
afterEach(() => closeTraceCursors());

test("every mode: the sign-in has Keep me signed in, which sets a hashed, 30-day remember-me cookie", async () => {
  for (const mode of MODES) {
    const page = await getPage(at(mode, "login"));
    assert.equal(page.status, 200, mode);
    assert.match(page.text, /<label class="check"><input type="checkbox" name="remember" value="on"[^>]*> Keep me signed in<\/label>/, mode);
    const trace = await traceCursor(ID, "portal", mode);
    const { remember, result } = await signIn(mode);
    const cookie = cookieOf(result, REMEMBER)!;
    assert.match(cookie, new RegExp(`^${REMEMBER}=[0-9a-f]{64};`), cookie);
    const attrs = cookie.split("; ").slice(1);
    for (const a of ["Max-Age=2592000", `Path=/v/${ID}/${mode}/`, "HttpOnly", "SameSite=Lax"]) assert.ok(attrs.includes(a), `${mode}: ${a} in ${cookie}`);
    const token = remember.slice(REMEMBER.length + 1);
    const stored = (await portalSql(`SELECT token_hash FROM remember_tokens WHERE scope = '${ID}/${mode}' AND customer_id = 3`)).trim();
    assert.equal(stored, sha256(token), `${mode}: only the hash is stored`);
    assert.equal((await portalSql(`SELECT count(*) FROM remember_tokens WHERE token_hash = '${token}'`)).trim(), "0");
    await trace.next((e) => e["detail"] === "remember-me token issued for anna.berg");
    // Without the box: a session, no remember-me cookie, no row.
    const plain = await signIn(mode, false);
    assert.equal(plain.remember, "", mode);
    assert.equal(await rememberRows(mode), 1, mode);
  }
});

test("every mode: a remember-me cookie alone starts a new session, once", async () => {
  for (const mode of MODES) {
    const { remember } = await signIn(mode);
    const trace = await traceCursor(ID, "portal", mode);
    const back = await invoices(mode, remember);
    assert.ok(welcomed(back), `${mode}: ${back.status} ${back.location}`);
    await trace.next((e) => e["kind"] === "session" && e["detail"] === "restored from remember-me for anna.berg");
    // A new session cookie, and the token is rotated: the old one is used up.
    const session = pairOf(back, SESSION)!;
    const next = pairOf(back, REMEMBER)!;
    assert.ok(session && next && next !== remember, `${mode}: ${back.setCookies.join(" | ")}`);
    assert.ok(welcomed(await invoices(mode, session)), `${mode}: the new session works`);
    assert.ok(refused(await invoices(mode, remember), mode), `${mode}: a used token is dead`);
    assert.ok(welcomed(await invoices(mode, next)), `${mode}: the rotated token works`);
    // A made-up token is no session, and its cookie is cleared.
    const fake = await invoices(mode, `${REMEMBER}=${"a".repeat(64)}`);
    assert.ok(refused(fake, mode));
    assert.match(cookieOf(fake, REMEMBER) ?? "", /Expires=Thu, 01 Jan 1970/);
  }
});

test("vulnerable: a copied session cookie still works after Sign out", async () => {
  const { session, remember } = await signIn("vulnerable");
  const trace = await traceCursor(ID, "portal", "vulnerable");
  const out = await signOut("vulnerable", `${session}; ${remember}`);
  // The browser is told to forget both cookies...
  assert.match(cookieOf(out, SESSION) ?? "", /Expires=Thu, 01 Jan 1970/);
  assert.match(cookieOf(out, REMEMBER) ?? "", /Expires=Thu, 01 Jan 1970/);
  await trace.next((e) => e["detail"] === "signed out anna.berg: session still open on the server, remember-me token still valid");
  // ...but the server forgot neither.
  assert.ok(welcomed(await invoices("vulnerable", session)), "the copied session cookie");
  assert.equal(await rememberRows("vulnerable"), 1);

  const f = (await fences()).vulnerable;
  await signInAndOutInAttacker("vulnerable", f);
  const stash = await inAttacker([f[2]!]);
  assert.equal(stash.code, 0, stash.stdout + stash.stderr);
  assert.match(stash.stdout, /Stashed nordvik_portal_session for session-logout\/vulnerable/);
  assert.ok(welcomed(await land("vulnerable", [SESSION])), "the stolen session lands on Anna's invoices in the Victim pane");
});

test("naive: the session cookie dies at Sign out, the remember-me cookie brings it back", async () => {
  const { session, remember } = await signIn("naive");
  const trace = await traceCursor(ID, "portal", "naive");
  await signOut("naive", `${session}; ${remember}`);
  await trace.next((e) => e["detail"] === "signed out anna.berg: session ended, remember-me token still valid");
  assert.ok(refused(await invoices("naive", session), "naive"), "the copied session cookie is dead");
  const jar = await invoices("naive", `${session}; ${remember}`);
  assert.ok(welcomed(jar), "the copied jar signs back in");
  await trace.next((e) => e["detail"] === "restored from remember-me for anna.berg");

  const f = (await fences()).naive;
  await signInAndOutInAttacker("naive", f);
  const plain = await inAttacker([f[2]!]);
  assert.equal(plain.code, 0, plain.stdout + plain.stderr);
  assert.ok(refused(await land("naive", [SESSION]), "naive"), "the session alone lands on the sign-in page");
  const whole = await inAttacker([f[3]!]);
  assert.equal(whole.code, 0, whole.stdout + whole.stderr);
  assert.ok(welcomed(await land("naive", [SESSION, REMEMBER])), "the whole jar lands on Anna's invoices");
});

test("fixed: neither works, and the remember-me row is gone", async () => {
  const { session, remember } = await signIn("fixed");
  assert.equal(await rememberRows("fixed"), 1);
  const trace = await traceCursor(ID, "portal", "fixed");
  const out = await signOut("fixed", `${session}; ${remember}`);
  assert.match(cookieOf(out, SESSION) ?? "", /Expires=Thu, 01 Jan 1970/);
  assert.match(cookieOf(out, REMEMBER) ?? "", /Expires=Thu, 01 Jan 1970/);
  await trace.next((e) => e["detail"] === "signed out anna.berg: session ended, remember-me token revoked");
  assert.equal(await rememberRows("fixed"), 0, "the token is revoked on the server");
  assert.ok(refused(await invoices("fixed", session), "fixed"), "the copied session cookie");
  assert.ok(refused(await invoices("fixed", remember), "fixed"), "the copied remember-me cookie");
  assert.ok(refused(await invoices("fixed", `${session}; ${remember}`), "fixed"), "the copied jar");

  const f = (await fences()).fixed;
  await signInAndOutInAttacker("fixed", f);
  assert.equal(await rememberRows("fixed"), 0);
  const plain = await inAttacker([f[2]!]);
  assert.equal(plain.code, 0, plain.stdout + plain.stderr);
  assert.ok(refused(await land("fixed", [SESSION]), "fixed"), "the session alone lands on the sign-in page");
  const whole = await inAttacker([f[3]!]);
  assert.equal(whole.code, 0, whole.stdout + whole.stderr);
  assert.ok(refused(await land("fixed", [SESSION, REMEMBER]), "fixed"), "the whole jar too: the token is revoked");
});

test("fixed: Sign out on one device does not sign out another session", async () => {
  const laptop = await signIn("fixed");
  const phone = await signIn("fixed");
  assert.equal(await rememberRows("fixed"), 2);
  await signOut("fixed", `${laptop.session}; ${laptop.remember}`);
  assert.ok(refused(await invoices("fixed", laptop.session), "fixed"));
  assert.ok(welcomed(await invoices("fixed", phone.session)), "the phone's session is still signed in");
  assert.equal(await rememberRows("fixed"), 1, "only the laptop's token is revoked");
  assert.ok(welcomed(await invoices("fixed", phone.remember)), "the phone's remember-me still works");
});

test("every mode: a remember-me token older than 30 days is refused and its cookie cleared", async () => {
  for (const mode of MODES) {
    const token = (mode === "vulnerable" ? "1" : mode === "naive" ? "2" : "3").repeat(64);
    await portalSql(`INSERT INTO remember_tokens (scope, customer_id, token_hash, created_at) VALUES ('${ID}/${mode}', 3, '${sha256(token)}', now() - interval '31 days')`);
    const r = await invoices(mode, `${REMEMBER}=${token}`);
    assert.ok(refused(r, mode), `${mode}: ${r.status} ${r.location}`);
    assert.equal(pairOf(r, SESSION), undefined, `${mode}: no session`);
    assert.match(cookieOf(r, REMEMBER) ?? "", /Expires=Thu, 01 Jan 1970/, mode);
  }
});

test("every mode: at most 10 remember-me tokens per customer, the oldest goes first", async () => {
  for (const mode of MODES) {
    const tokens: string[] = [];
    for (let i = 0; i < 11; i++) tokens.push((await signIn(mode)).remember);
    assert.equal(await rememberRows(mode), 10, mode);
    assert.ok(refused(await invoices(mode, tokens[0]!), mode), `${mode}: the oldest token is dead`);
    assert.ok(welcomed(await invoices(mode, tokens[1]!)), `${mode}: the second oldest still works`);
    assert.ok(welcomed(await invoices(mode, tokens[10]!)), `${mode}: the newest works`);
  }
});

test("every mode: a live session leaves a used or unknown remember-me cookie alone", async () => {
  for (const mode of MODES) {
    const { session } = await signIn(mode, false);
    const r = await invoices(mode, `${session}; ${REMEMBER}=${"b".repeat(64)}`);
    assert.ok(welcomed(r), mode);
    assert.equal(cookieOf(r, REMEMBER), undefined, `${mode}: no Set-Cookie for the remember-me cookie`);
  }
});

test("every mode: a password reset ends the customer's remember-me tokens too (SEC3)", async () => {
  for (const mode of MODES) {
    const { remember } = await signIn(mode);
    // Another customer's token in the same mode stays.
    const erik = await postForm(at(mode, "login"), { customer: "erik.lund", secret: "lingonberry-2021", remember: "on" }); // secret-scan:allow
    const erikRemember = pairOf(erik, REMEMBER)!;
    const address = "anna.berg@nordvik.example";
    assert.equal((await postForm(at(mode, "reset"), { address })).status, 200);
    const code = (await portalSql(`SELECT code FROM password_resets WHERE scope = '${ID}/${mode}' ORDER BY id DESC LIMIT 1`)).trim();
    assert.match(code, /^\d{6}$/, mode);
    const done = await postForm(at(mode, "reset"), { address, code, secret: "sec3-new-secret" });
    assert.match(done.text, /Your password has been changed\./, mode);
    assert.ok(refused(await invoices(mode, remember), mode), `${mode}: the remember-me cookie from before the reset is dead`);
    assert.equal(Number((await portalSql(`SELECT count(*) FROM remember_tokens r JOIN customers c ON c.id = r.customer_id WHERE r.scope = '${ID}/${mode}' AND c.username = 'anna.berg'`)).trim()), 0, mode);
    const e = await invoices(mode, erikRemember);
    assert.ok(e.status === 200 && e.text.includes("<h1>Welcome back, erik.lund</h1>"), `${mode}: Erik's token still works`);
    // Anna's password back for the next mode.
    await resetA07Portal();
  }
});

test("a password change anywhere ends the customer's remember-me cookies in every mode (SEC3b)", async () => {
  const annaRows = async () => Number((await portalSql("SELECT count(*) FROM remember_tokens r JOIN customers c ON c.id = r.customer_id WHERE c.username = 'anna.berg'")).trim());
  const remembered = async () => Object.fromEntries(await Promise.all(MODES.map(async (m) => [m, (await signIn(m)).remember] as const))) as Record<Mode, string>;
  const allDead = async (tokens: Record<Mode, string>, how: string) => {
    for (const m of MODES) assert.ok(refused(await invoices(m, tokens[m]), m), `${how}: ${m}'s remember-me cookie is dead`);
    assert.equal(await annaRows(), 0, how);
  };
  const address = "anna.berg@nordvik.example";
  try {
    // The built-in reset of another lesson's mount.
    let tokens = await remembered();
    const other = portalBase("user-enum-messages", "fixed");
    await postForm(`${other}/reset`, { address });
    const code = (await portalSql("SELECT code FROM password_resets WHERE scope = 'user-enum-messages/fixed' ORDER BY id DESC LIMIT 1")).trim();
    assert.match((await postForm(`${other}/reset`, { address, code, secret: "sec3b-new-secret" })).text, /Your password has been changed\./);
    await allDead(tokens, "built-in reset");
    await resetA07Portal();
    // A reset link (predictable-reset-token's Fixed: a token we plant, stored as its SHA-256).
    tokens = await remembered();
    const link = "c".repeat(64);
    await portalSql(`INSERT INTO reset_tokens (scope, customer_id, token) SELECT 'predictable-reset-token/fixed', id, '${sha256(link)}' FROM customers WHERE username = 'anna.berg'`);
    assert.match((await postForm(`${portalBase("predictable-reset-token", "fixed")}/reset/choose`, { token: link, secret: "sec3b-new-secret" })).text, /Your password has been changed\./);
    await allDead(tokens, "reset link");
    await resetA07Portal();
    // Account → Change password (horizontal-password's Fixed).
    tokens = await remembered();
    const hp = portalBase("horizontal-password", "fixed");
    const jar = pairOf(await postForm(`${hp}/login`, ANNA), SESSION)!;
    const changed = await postForm(`${hp}/account/password`, { customer: ANNA.customer, current: ANNA.secret, secret: "sec3b-new-secret" }, jar);
    assert.equal(changed.status, 200, changed.text.slice(0, 300));
    await allDead(tokens, "change password");
  } finally {
    await resetA07Portal();
  }
});

/** The Victim pane's browser across replays: a cookie stays until a Set-Cookie replaces or expires it. */
async function replayInBrowser(mode: Mode, jar: Map<string, string>): Promise<PageResult> {
  const r = await replayUseCookie(ID, mode);
  assert.equal(r.status, 303, `${mode}: something is stashed`);
  for (const c of r.setCookies) {
    const pair = c.split(";")[0]!;
    const name = pair.slice(0, pair.indexOf("="));
    if (/; Max-Age=0(;|$)/.test(c)) jar.delete(name);
    else jar.set(name, pair);
  }
  return getPage(r.location, [...jar.values()].join("; "));
}

test("fixed: after a whole-jar replay, a session-only replay does not sign in with the remember-me cookie the browser kept", async () => {
  const stash = async (pair: string) => {
    const r = await inAttacker([`printf '%s' '${pair}' | /opt/tools/use-cookie.py ${ID}/fixed`]);
    assert.equal(r.code, 0, r.stdout + r.stderr);
  };
  const browser = new Map<string, string>();
  // The first run: Anna's whole jar, still valid, lands in the browser (session and remember-me cookie).
  const first = await signIn("fixed");
  await stash(first.session);
  await stash(first.remember);
  assert.ok(welcomed(await replayInBrowser("fixed", browser)), "the valid jar lands on Anna's invoices");
  assert.ok(browser.has(REMEMBER), "the browser now holds a remember-me cookie");
  // The second run: a session that Sign out ended, replayed on its own.
  const second = await signIn("fixed", false);
  await signOut("fixed", second.session);
  await stash(second.session);
  const landing = await replayInBrowser("fixed", browser);
  assert.ok(!browser.has(REMEMBER), "the replay expired the old remember-me cookie");
  assert.ok(refused(landing, "fixed"), "the dead session alone lands on the sign-in page");
});
