// A05 debug-switch-user: the shop's developer toolbar left on in production. Vulnerable has the strip on every page,
// the profiler at `_debug/` (its Security panel names switch user) and the switch-user listener for any signed-in
// user, so Anna's `account?_switch_user=admin` lands in the back office. Naive turns the toolbar off, but the
// listener is not part of it. Fixed lets only admins switch.
import { afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { a05Base, closeTraceCursors, demoFences, getPage, postForm, restoreShopUsers, traceCursor } from "./helpers.ts";
import type { PageResult } from "./helpers.ts";

const ID = "debug-switch-user";
const LESSON = "A05/debug-features/switch-user.md";
type Mode = "vulnerable" | "naive" | "fixed";
const base = (mode: Mode) => a05Base(ID, mode);
const SECRETS: Record<string, string> = { "anna.berg": "midsommar-pole-7", admin: "nordvik-admin-demo-only" }; // secret-scan:allow
const STRIP = /<aside class="dev-toolbar" aria-label="Developer toolbar">Dev toolbar · 200 · \d+ ms · 3 queries · Switch user: on · <a href="\/v\/debug-switch-user\/vulnerable\/_debug\/">Profiler<\/a><\/aside>/;
const SECURITY = "Switch user: on, for any signed-in user. Add ?_switch_user=&lt;customer name&gt; to any address.";
const WELCOME_ADMIN = /<span class="greeting">Welcome back, admin<\/span>/;

// The shop's users as seeded (another lesson may have signed some up or changed the admin's password).
before(restoreShopUsers);
afterEach(closeTraceCursors);

const cookieOf = (r: PageResult): string => r.setCookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith("nordvik_session=")) ?? "";

async function signIn(mode: Mode, user: string): Promise<string> {
  const r = await postForm(`${base(mode)}login`, { customer: user, secret: SECRETS[user]! });
  assert.equal(r.status, 303, `${mode}: sign-in as ${user}`);
  const cookie = cookieOf(r);
  assert.ok(cookie, `${mode}: a session cookie`);
  return cookie;
}

/** GETs `path?_switch_user=<to>` and expects the 303 to `landing` with a new session cookie on the mode's path; returns it. */
async function switchTo(mode: Mode, cookie: string, to: string, landing: "admin" | "account", path = "account"): Promise<string> {
  const r = await getPage(`${base(mode)}${path}?_switch_user=${encodeURIComponent(to)}`, cookie);
  assert.equal(r.status, 303, `${mode}: switch to ${to}`);
  assert.equal(r.location, `/v/${ID}/${mode}/${landing}`, `${mode}: switch to ${to}`);
  assert.match(r.setCookies[0] ?? "", new RegExp(`^nordvik_session=[0-9a-f]{64}; Path=/v/${ID}/${mode}/; HttpOnly; SameSite=Lax$`), `${mode}: the cookie's path`);
  return cookieOf(r);
}

test("the lesson's fences are the brief's: Anna's sign-in, _debug/ and the switch", async () => {
  const signIn = ["anna.berg", "midsommar-pole-7"]; // secret-scan:allow
  assert.deepEqual(await demoFences(LESSON, "victim"), [...signIn, ...signIn, ...signIn]);
  assert.deepEqual(await demoFences(LESSON, "victim-link"), ["_debug/", "account?_switch_user=admin", "_debug/", "account?_switch_user=admin", "account?_switch_user=admin"]);
  assert.deepEqual(await demoFences(LESSON, "attacker-terminal"), []);
});

test("vulnerable: every page has the strip; the profiler's Security panel names switch user; Anna switches to admin and the admin page says Welcome back, admin", async () => {
  for (const path of ["", "login"]) assert.match((await getPage(`${base("vulnerable")}${path}`)).text, STRIP, `/${path}`);
  const anna = await signIn("vulnerable", "anna.berg");
  const account = await getPage(`${base("vulnerable")}account`, anna);
  assert.match(account.text, /<h1>Welcome back, anna\.berg<\/h1>/);
  assert.match(account.text, STRIP);

  const profiler = await getPage(`${base("vulnerable")}_debug/`, anna);
  assert.equal(profiler.status, 200);
  for (const h of ["Request", "Database", "Security", "Users"]) assert.match(profiler.text, new RegExp(`<h2>${h}</h2>`), h);
  assert.ok(profiler.text.includes(SECURITY), "the Security panel");
  assert.ok(profiler.text.includes("User: anna.berg (customer)"), "the request's user");
  assert.match(profiler.text, /MySQL 8\.\d+\.\d+ · 2 queries/);
  for (const [u, role] of [["admin", "admin"], ["erik.lund", "customer"], ["anna.berg", "customer"], ["ida.sund", "customer"]]) {
    assert.ok(profiler.text.includes(`<li>${u} <span class="role">${role}</span></li>`), u);
  }
  assert.equal((profiler.text.match(/<li>/g) ?? []).length, 8, "the eight users");

  const admin = await switchTo("vulnerable", anna, "admin", "admin");
  const office = await getPage(`${base("vulnerable")}admin`, admin);
  assert.equal(office.status, 200);
  assert.match(office.text, WELCOME_ADMIN);
  assert.match(office.text, /<span class="stat-label">Revenue<\/span>/);
  assert.match(office.text, STRIP);
  // The switch replaced Anna's session.
  assert.equal((await getPage(`${base("vulnerable")}account`, anna)).status, 303);
});

test("vulnerable: without a session, ?_switch_user redirects to login", async () => {
  for (const path of ["account", "", "_debug/", "admin"]) {
    const r = await getPage(`${base("vulnerable")}${path}?_switch_user=admin`);
    assert.equal(r.status, 303, `/${path}`);
    assert.equal(r.location, `/v/${ID}/vulnerable/login`, `/${path}`);
    assert.deepEqual(r.setCookies, [], `/${path}: no session`);
  }
});

test("naive: no strip, _debug/ is 404, the switch still lands on admin", async () => {
  const anna = await signIn("naive", "anna.berg");
  for (const path of ["", "login", "account"]) assert.doesNotMatch((await getPage(`${base("naive")}${path}`, anna)).text, /dev-toolbar|Dev toolbar/, `/${path}`);
  const debug = await getPage(`${base("naive")}_debug/`, anna);
  assert.equal(debug.status, 404);
  assert.match(debug.text, /<h1>Not found<\/h1>/);
  assert.ok(!debug.text.includes("Switch user"), "no profiler");
  const admin = await switchTo("naive", anna, "admin", "admin");
  assert.match((await getPage(`${base("naive")}admin`, admin)).text, WELCOME_ADMIN);
});

test("fixed: the switch is 403 You may not switch to another user.; admin switches to erik.lund and _exit returns", async () => {
  const anna = await signIn("fixed", "anna.berg");
  assert.doesNotMatch((await getPage(`${base("fixed")}account`, anna)).text, /dev-toolbar/);
  assert.equal((await getPage(`${base("fixed")}_debug/`, anna)).status, 404);
  const refused = await getPage(`${base("fixed")}account?_switch_user=admin`, anna);
  assert.equal(refused.status, 403);
  assert.match(refused.text, /<h1>Access denied<\/h1><p class="muted">You may not switch to another user\.<\/p>/);
  assert.deepEqual(refused.setCookies, []);
  assert.match((await getPage(`${base("fixed")}account`, anna)).text, /<h1>Welcome back, anna\.berg<\/h1>/, "Anna is still Anna");
  assert.equal((await getPage(`${base("fixed")}admin`, anna)).location, `/v/${ID}/fixed/account`, "and not an admin");

  // The legitimate use: the shop's admin sees what Erik sees, then goes back.
  const admin = await signIn("fixed", "admin");
  const erik = await switchTo("fixed", admin, "erik.lund", "account", "admin");
  assert.match((await getPage(`${base("fixed")}account`, erik)).text, /<h1>Welcome back, erik\.lund<\/h1>/);
  assert.equal((await getPage(`${base("fixed")}account?_switch_user=admin`, erik)).status, 403, "a switched customer may not switch on");
  const back = await switchTo("fixed", erik, "_exit", "admin");
  assert.match((await getPage(`${base("fixed")}admin`, back)).text, WELCOME_ADMIN);
});

test("a switched session is not signed in under another mode's base", async () => {
  const anna = await signIn("vulnerable", "anna.berg");
  const admin = await switchTo("vulnerable", anna, "admin", "admin");
  for (const mode of ["naive", "fixed"] as const) {
    const r = await getPage(`${base(mode)}admin`, admin);
    assert.equal(r.status, 303, mode);
    assert.equal(r.location, `/v/${ID}/${mode}/login`, mode);
  }
  const naiveAdmin = await switchTo("naive", await signIn("naive", "anna.berg"), "admin", "admin");
  for (const mode of ["vulnerable", "fixed"] as const) assert.equal((await getPage(`${base(mode)}admin`, naiveAdmin)).location, `/v/${ID}/${mode}/login`, mode);
});

test("the trace shows the allowed and the refused switch", async () => {
  const vul = await signIn("vulnerable", "anna.berg");
  const cur = await traceCursor(ID, "shop", "vulnerable");
  await switchTo("vulnerable", vul, "admin", "admin");
  const allowed = await cur.next((e) => e["mode"] === "vulnerable" && e["kind"] === "session");
  assert.equal(allowed["detail"], "switch user: anna.berg → admin (allowed: any signed-in user)");

  const fixed = await signIn("fixed", "anna.berg");
  const later = await traceCursor(ID, "shop", "fixed");
  await getPage(`${base("fixed")}account?_switch_user=admin`, fixed);
  const refused = await later.next((e) => e["mode"] === "fixed" && e["kind"] === "session");
  assert.equal(refused["detail"], "switch user: anna.berg → admin refused (admins only)");
});
