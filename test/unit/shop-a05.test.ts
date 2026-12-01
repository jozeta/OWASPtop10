import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Collection } from "mongodb";
import type { Pool } from "mysql2/promise";
import type { Tracer } from "../../packages/trace/src/client.ts";
import type { Mode } from "../../packages/trace/src/types.ts";
import type { Member } from "../../targets/shop/src/mongo.ts";
import { VARIANTS } from "../../targets/shop/src/variants/index.ts";
import type { ShopDeps } from "../../targets/shop/src/variants/index.ts";
import { policy as vulnerablePolicy } from "../../targets/shop/src/variants/debug-switch-user/vulnerable.ts";
import { policy as naivePolicy } from "../../targets/shop/src/variants/debug-switch-user/naive.ts";
import { policy as fixedPolicy } from "../../targets/shop/src/variants/debug-switch-user/fixed.ts";

// A05 debug-switch-user: the shop's developer toolbar (the strip, the profiler at `_debug/` and the switch-user
// listener) against a stand-in database, mounted as server.ts mounts a mode.

type Ev = Parameters<Tracer>[0];
const ID = "debug-switch-user";
const PASSWORDS: Record<string, string> = { "anna.berg": "midsommar-pole-7", admin: "nordvik-admin-demo-only" }; // secret-scan:allow
const USERS = [
  { id: 1, username: "admin", role: "admin" },
  { id: 2, username: "erik.lund", role: "customer" },
  { id: 3, username: "anna.berg", role: "customer" },
  { id: 4, username: "sofia.nyman", role: "customer" },
  { id: 5, username: "lars.holm", role: "customer" },
  { id: 6, username: "maja.ek", role: "customer" },
  { id: 7, username: "nils.strand", role: "customer" },
  { id: 8, username: "ida.sund", role: "customer" },
];

/** The shop's database as far as these pages ask it: sign-in, the user lookup, account, admin and the profiler. */
const db = {
  async execute(sql: string, params: unknown[]) {
    if (sql.includes("password_hash = MD5(?)")) {
      const [name, secret] = params as string[];
      return [PASSWORDS[name!] === secret ? USERS.filter((u) => u.username === name) : []];
    }
    if (sql.startsWith("SELECT id, username, role FROM users WHERE username = ?")) return [USERS.filter((u) => u.username === params[0])];
    if (sql.includes("FROM orders o")) return [[]];
    throw new Error(`unexpected execute: ${sql}`);
  },
  async query(sql: string) {
    if (sql.includes("COALESCE(SUM(total_sek), 0) AS revenue")) return [[{ revenue: 0, orders: 0, customers: 7, open: 0 }]];
    if (sql.includes("FROM orders o")) return [[]];
    if (sql.startsWith("SELECT name, price_sek, description FROM products")) return [[{ name: "Wool throw", price_sek: 899, description: "Warm" }]];
    if (sql === "SELECT VERSION() AS version") return [[{ version: "8.4.3" }]];
    if (sql === "SELECT username, role FROM users ORDER BY id LIMIT 8") return [USERS.map(({ username, role }) => ({ username, role }))];
    throw new Error(`unexpected query: ${sql}`);
  },
} as unknown as Pool;

async function serve(mode: Mode): Promise<{ base: string; events: Ev[]; close: () => void }> {
  const events: Ev[] = [];
  const deps: ShopDeps = { db, club: {} as Collection<Member>, trace: (e) => void events.push(e), variant: ID, mode };
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use(`/v/${ID}/${mode}`, VARIANTS[ID]![mode]!(deps));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}/v/${ID}/${mode}`, events, close: () => server.close() };
}

type Page = { status: number; text: string; location: string; cookie: string; setCookie: string };
async function get(url: string, cookie = ""): Promise<Page> {
  const r = await fetch(url, { redirect: "manual", headers: cookie ? { cookie } : {} });
  const setCookie = r.headers.getSetCookie()[0] ?? "";
  return { status: r.status, text: await r.text(), location: r.headers.get("location") ?? "", cookie: setCookie.split(";")[0] ?? "", setCookie };
}
async function signIn(base: string, user: string): Promise<string> {
  const r = await fetch(`${base}/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ customer: user, secret: PASSWORDS[user]! }) });
  assert.equal(r.status, 303);
  return r.headers.getSetCookie()[0]!.split(";")[0]!;
}

const STRIP = /<aside class="dev-toolbar" aria-label="Developer toolbar">Dev toolbar · 200 · \d+ ms · 3 queries · Switch user: on · <a href="\/v\/debug-switch-user\/vulnerable\/_debug\/">Profiler<\/a><\/aside>/;
const SECURITY = "Switch user: on, for any signed-in user. Add ?_switch_user=&lt;customer name&gt; to any address.";

test("the mode policies are the brief's", () => {
  assert.equal(vulnerablePolicy.toolbar, true);
  assert.equal(naivePolicy.toolbar, false);
  assert.equal(fixedPolicy.toolbar, false);
  const anna = { username: "anna.berg", role: "customer" };
  const admin = { username: "admin", role: "admin" };
  assert.ok(vulnerablePolicy.canSwitch !== false && vulnerablePolicy.canSwitch(anna) && vulnerablePolicy.canSwitch(admin));
  assert.ok(naivePolicy.canSwitch !== false && naivePolicy.canSwitch(anna));
  assert.equal(fixedPolicy.canSwitch, false, "no switching at all in production");
  assert.deepEqual(Object.keys(VARIANTS[ID]!).sort(), ["fixed", "naive", "vulnerable"]);
});

test("vulnerable: every page has the strip; the profiler has the four panels; Anna switches to admin", async () => {
  const s = await serve("vulnerable");
  try {
    for (const path of ["/", "/login"]) assert.match((await get(`${s.base}${path}`)).text, STRIP, path);
    const profiler = await get(`${s.base}/_debug/`);
    assert.equal(profiler.status, 200);
    for (const h of ["Request", "Database", "Security", "Users"]) assert.match(profiler.text, new RegExp(`<h2>${h}</h2>`), h);
    assert.ok(profiler.text.includes(SECURITY), "the Security panel");
    assert.ok(profiler.text.includes("SELECT username, role FROM users ORDER BY id LIMIT 8"), "the request's queries");
    assert.ok(profiler.text.includes("MySQL 8.4.3"), "the server");
    for (const u of USERS) assert.ok(profiler.text.includes(`<li>${u.username} <span class="role">${u.role}</span></li>`), u.username);
    assert.match(profiler.text, /<script src="\/static\/frame\.js" defer><\/script>/);

    const anna = await signIn(s.base, "anna.berg");
    const account = await get(`${s.base}/account`, anna);
    assert.match(account.text, /Welcome back, anna\.berg/);
    assert.match(account.text, STRIP);
    const sw = await get(`${s.base}/account?_switch_user=admin`, anna);
    assert.equal(sw.status, 303);
    assert.equal(sw.location, `/v/${ID}/vulnerable/admin`);
    assert.match(sw.setCookie, /^nordvik_session=[0-9a-f]{64}; Path=\/v\/debug-switch-user\/vulnerable\/; HttpOnly; SameSite=Lax$/);
    const admin = await get(`${s.base}/admin`, sw.cookie);
    assert.equal(admin.status, 200);
    assert.match(admin.text, /<span class="greeting">Welcome back, admin<\/span>/);
    assert.match(admin.text, STRIP);
    // The old session is gone: the switch replaced it.
    assert.equal((await get(`${s.base}/account`, anna)).status, 303);
    assert.deepEqual(s.events.map((e) => [e.kind, e.detail]), [["session", "switch user: anna.berg → admin (allowed: any signed-in user)"]]);
    // _exit goes back to Anna.
    const exit = await get(`${s.base}/admin?_switch_user=_exit`, sw.cookie);
    assert.equal(exit.status, 303);
    assert.equal(exit.location, `/v/${ID}/vulnerable/account`);
    assert.match((await get(`${s.base}/account`, exit.cookie)).text, /Welcome back, anna\.berg/);
  } finally {
    s.close();
  }
});

test("vulnerable and naive: without a session, ?_switch_user redirects to login; an unknown user is 404 No such user.", async () => {
  for (const mode of ["vulnerable", "naive"] as const) {
    const s = await serve(mode);
    try {
      const r = await get(`${s.base}/account?_switch_user=admin`);
      assert.equal(r.status, 303, mode);
      assert.equal(r.location, `/v/${ID}/${mode}/login`, mode);
      const who = await signIn(s.base, "anna.berg");
      for (const bad of ["nobody", "<b>x</b>", "x".repeat(200)]) {
        const nf = await get(`${s.base}/account?_switch_user=${encodeURIComponent(bad)}`, who);
        assert.equal(nf.status, 404, `${mode} ${bad}`);
        assert.match(nf.text, /No such user\./);
        assert.ok(!nf.text.includes("<b>x</b>"));
      }
      const twice = await get(`${s.base}/account?_switch_user=admin&_switch_user=erik.lund`, who);
      assert.equal(twice.status, 404, `${mode}: a repeated parameter`);
    } finally {
      s.close();
    }
  }
});

test("naive: no strip, _debug/ is 404, the switch still lands on admin", async () => {
  const s = await serve("naive");
  try {
    const anna = await signIn(s.base, "anna.berg");
    const account = await get(`${s.base}/account`, anna);
    assert.doesNotMatch(account.text, /dev-toolbar|Dev toolbar/);
    const debug = await get(`${s.base}/_debug/`, anna);
    assert.equal(debug.status, 404);
    assert.match(debug.text, /<h1>Not found<\/h1>/);
    assert.ok(!debug.text.includes("Switch user"));
    const sw = await get(`${s.base}/account?_switch_user=admin`, anna);
    assert.equal(sw.status, 303);
    assert.equal(sw.location, `/v/${ID}/naive/admin`);
    assert.match((await get(`${s.base}/admin`, sw.cookie)).text, /Welcome back, admin/);
  } finally {
    s.close();
  }
});

test("fixed: switching is off; every _switch_user, _exit included, is the 404 Not found, for anyone, and the session is unchanged", async () => {
  const s = await serve("fixed");
  try {
    const anna = await signIn(s.base, "anna.berg");
    const admin = await signIn(s.base, "admin");
    const notFound = async (path: string, cookie: string, what: string) => {
      const r = await get(`${s.base}${path}`, cookie);
      assert.equal(r.status, 404, what);
      assert.match(r.text, /<h1>Not found<\/h1><p class="muted">We could not find that page\.<\/p>/, what);
      assert.equal(r.setCookie, "", `${what}: no new session`);
    };
    await notFound("/account?_switch_user=admin", anna, "Anna to admin");
    await notFound("/account?_switch_user=admin", "", "no session");
    await notFound("/admin?_switch_user=erik.lund", admin, "admin to erik.lund");
    await notFound("/admin?_switch_user=_exit", admin, "admin _exit");
    await notFound("/account?_switch_user=_exit", anna, "Anna _exit");
    // The unknown-route 404 is the same page.
    await notFound("/_debug/", anna, "the profiler");
    assert.match((await get(`${s.base}/account`, anna)).text, /Welcome back, anna\.berg/, "Anna stays herself");
    assert.match((await get(`${s.base}/admin`, admin)).text, /<span class="greeting">Welcome back, admin<\/span>/, "admin stays admin");
    assert.deepEqual(
      s.events.map((e) => e.detail),
      [
        "switch user: anna.berg → admin refused (switching is off)",
        "switch user: anonymous → admin refused (switching is off)",
        "switch user: admin → erik.lund refused (switching is off)",
        "switch user: admin → _exit refused (switching is off)",
        "switch user: anna.berg → _exit refused (switching is off)",
      ],
    );
    assert.ok(s.events.every((e) => e.kind === "session" && e.variant === ID && e.mode === "fixed"));
  } finally {
    s.close();
  }
});

test("only GET switches: a POST with ?_switch_user is the page's own answer", async () => {
  const s = await serve("vulnerable");
  try {
    const anna = await signIn(s.base, "anna.berg");
    const r = await fetch(`${s.base}/logout?_switch_user=admin`, { method: "POST", redirect: "manual", headers: { cookie: anna } });
    assert.equal(r.status, 303);
    assert.equal(r.headers.get("location"), "login");
    assert.equal(s.events.length, 0);
  } finally {
    s.close();
  }
});
