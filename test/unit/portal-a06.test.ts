import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import type pg from "pg";
import type { Tracer } from "../../packages/trace/src/client.ts";
import { LODASH_BASE_PORT, LODASH_ROOT, VARIANT } from "../../targets/portal/src/variants/lodash-pollution/constants.ts";
import { BODY_LIMIT, CHILD_ENV, LODASH_PREFIX, RESTART, UNAVAILABLE, childArgs, childEnv, killAndWait, proxyTo, recentRestarts, restartDelay } from "../../targets/portal/src/variants/lodash-pollution/host.ts";
import { lodashNotice, noticesText } from "../../targets/portal/src/variants/lodash-pollution/notices.ts";
import { DEFAULT_PREFS, MESSAGES, PREFS_LIMIT, USER_SQL, accountPage, currentUser, importSettings, settingsRouter } from "../../targets/portal/src/variants/lodash-pollution/settings.ts";
import type { Merge, Prefs } from "../../targets/portal/src/variants/lodash-pollution/settings.ts";
import { VARIANTS } from "../../targets/portal/src/variants/index.ts";
import type { PortalDeps } from "../../targets/portal/src/variants/index.ts";

type Ev = Parameters<Tracer>[0];
const DIR = new URL("../../targets/portal/src/variants/lodash-pollution/", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, DIR), "utf8");

// ---- the import and the user object -----------------------------------------------------------------------------

test("importSettings hands merge the stored settings and the parsed JSON, and returns what merge returns", () => {
  const calls: [object, unknown][] = [];
  const merged = { merged: true };
  const merge: Merge = (target, source) => {
    calls.push([target, source]);
    return merged;
  };
  const stored: Prefs = { newsletter: true };
  assert.equal(importSettings(merge, stored, '{"newsletter":false,"__proto__":{"x":1}}'), merged);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]![0], stored, "the stored object itself, not a copy");
  // JSON.parse gives `__proto__` as an own key: what the old merge follows.
  assert.deepEqual(Object.keys(calls[0]![1] as object), ["newsletter", "__proto__"]);
  assert.throws(() => importSettings(merge, stored, "{newsletter: false}"), SyntaxError);
  assert.equal(calls.length, 1, "no merge for text that is not JSON");
});

const userDb = (rows: Record<number, { username: string; full_name: string; role: string }>) =>
  ({
    query: async (sql: string, params: unknown[]) => {
      assert.equal(sql, USER_SQL);
      const row = rows[params[0] as number];
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    },
  }) as unknown as pg.Pool;

test("currentUser: only an administrator's flag object has its own isAdmin; the query is traced", async () => {
  const events: Ev[] = [];
  const deps: PortalDeps = { db: userDb({ 1: { username: "admin", full_name: "Nordvik Administration", role: "admin" }, 3: { username: "anna.berg", full_name: "Anna Berg", role: "customer" } }), trace: (e) => void events.push(e), variant: VARIANT, mode: "fixed" };
  assert.deepEqual(await currentUser(deps, 1), { name: "admin", displayName: "Nordvik Administration", isAdmin: true });
  const anna = await currentUser(deps, 3);
  assert.deepEqual(anna, { name: "anna.berg", displayName: "Anna Berg" });
  assert.ok(!Object.hasOwn(anna!, "isAdmin"), "a customer's object has no isAdmin of its own: the lookup goes up the prototype chain");
  assert.equal(await currentUser(deps, 99), undefined);
  assert.ok(events.every((e) => e.kind === "sql" && e.detail.startsWith(USER_SQL)));
});

test("the lesson's ts quotes are settings.ts lines, and the brief's lines are there", () => {
  const src = read("settings.ts");
  for (const line of ["return merge(stored, JSON.parse(text)) as Prefs;", "if (!user.isAdmin) return forbidden(res);"]) assert.ok(src.includes(line), line);
  assert.match(src, /merge\(stored, JSON\.parse\(text\)\)/);
  const lesson = readFileSync(new URL("../../content/A06/server-libraries/lodash-merge.md", import.meta.url), "utf8");
  const ts = [...lesson.matchAll(/^```ts\n([\s\S]*?)^```/gm)].flatMap((m) => m[1]!.split("\n").map((l) => l.trim()).filter(Boolean));
  assert.ok(ts.length >= 2);
  for (const line of ts) assert.ok(src.includes(line), `not in settings.ts: ${line}`);
});

// ---- the pages ----------------------------------------------------------------------------------------------------

test("accountPage: the preferences as on/off, the export box with the stored JSON, and a quiet import field named settings", () => {
  const out = accountPage({ base: "/v/lodash-pollution/fixed", user: { username: "anna.berg", role: "customer" } }, { ...DEFAULT_PREFS, newsletter: false, note: `<script>"&'` });
  assert.match(out, /Invoice reminders: <strong>on<\/strong>/);
  assert.match(out, /Newsletter: <strong>off<\/strong>/);
  assert.match(out, /Language: <strong>English<\/strong>/);
  assert.match(out, /<textarea name="settings" rows="2" autocomplete="off" [^>]*data-1p-ignore[^>]*required><\/textarea>/);
  assert.match(out, /value="\{&quot;invoiceReminders&quot;:true,&quot;newsletter&quot;:false,&quot;language&quot;:&quot;en&quot;,&quot;note&quot;:&quot;&lt;script&gt;/);
  assert.ok(!out.includes("<script>\""), "escaped");
  assert.match(out, /<script src="\/static\/frame\.js" defer><\/script>/);
  assert.match(accountPage({ base: "/b" }, DEFAULT_PREFS, { kind: "alert", text: MESSAGES.notJson }), /<p class="alert" role="alert">That is not valid JSON\.<\/p>/);
});

/** The portal's database for the router: Anna's or the admin's sign-in, their user rows, the back office's list. */
const routerDb = {
  query: async (sql: string, params: unknown[] = []) => {
    if (sql.includes("crypt($2, COALESCE(c.password_hash, $3))")) {
      const admin = params[0] === "admin";
      return { rows: [admin ? { id: 1, username: "admin", role: "admin", email: "admin@nordvik.example" } : { id: 3, username: "anna.berg", role: "customer", email: "anna.berg@nordvik.example" }], rowCount: 1 };
    }
    if (sql === USER_SQL) return { rows: [params[0] === 1 ? { username: "admin", full_name: "Nordvik Administration", role: "admin" } : { username: "anna.berg", full_name: "Anna Berg", role: "customer" }], rowCount: 1 };
    if (sql.startsWith("SELECT username, full_name, email, role FROM customers")) return { rows: [{ username: "erik.lund", full_name: "Erik Lund", email: "erik.lund@nordvik.example", role: "customer" }], rowCount: 1 };
    if (sql.startsWith("SELECT count(*)")) return { rows: [{ n: "5" }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  },
} as unknown as pg.Pool;

async function serveSettings(merge: Merge, events: Ev[]) {
  const deps: PortalDeps = { db: routerDb, trace: (e) => void events.push(e), variant: VARIANT, mode: "fixed" };
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use("/v/lodash-pollution/fixed", settingsRouter(deps, { merge, notices: "lodash 4.17.21\nMIT\n\nnotice\n" }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v/lodash-pollution/fixed`;
  const signIn = async (customer: string) => {
    const res = await fetch(`${url}/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `customer=${customer}&secret=x` });
    assert.equal(res.status, 303);
    return { location: res.headers.get("location"), cookie: res.headers.getSetCookie()[0]!.split(";")[0]! };
  };
  return { url, signIn, close: () => server.close() };
}

// A merge that copies own keys one level deep: enough for the router's plumbing, and it never touches a prototype.
const shallow: Merge = (target, source) => Object.assign(target, Object.fromEntries(Object.entries(source as object)));

test("settingsRouter: a customer lands on account, imports, gets the messages and the trace; the back office refuses her", async () => {
  const events: Ev[] = [];
  const s = await serveSettings(shallow, events);
  try {
    const anna = await s.signIn("anna.berg");
    assert.equal(anna.location, "account");
    const post = (settings: string) => fetch(`${s.url}/account`, { method: "POST", headers: { cookie: anna.cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ settings }).toString() });
    const ok = await post('{"newsletter":false}');
    assert.equal(ok.status, 200);
    const page = await ok.text();
    assert.match(page, /Settings imported\./);
    assert.match(page, /Newsletter: <strong>off<\/strong>/);
    assert.ok(events.some((e) => e.kind === "note" && e.detail === "settings: imported keys newsletter"));
    assert.match(await (await post("{nope")).text(), /That is not valid JSON\./);
    const office = await fetch(`${s.url}/admin`, { headers: { cookie: anna.cookie } });
    assert.equal(office.status, 403);
    assert.match(await office.text(), /You do not have access to the back office\./);
    const notices = await fetch(`${s.url}/third-party-notices.txt`);
    assert.match(notices.headers.get("content-type") ?? "", /^text\/plain/);
    assert.ok((await notices.text()).startsWith("lodash 4.17.21\n"));
  } finally {
    s.close();
  }
});

test("settingsRouter: the administrator lands in the back office and the trace says who opened it", async () => {
  const events: Ev[] = [];
  const s = await serveSettings(shallow, events);
  try {
    const admin = await s.signIn("admin");
    assert.equal(admin.location, "admin");
    const office = await fetch(`${s.url}/admin`, { headers: { cookie: admin.cookie } });
    assert.equal(office.status, 200);
    const page = await office.text();
    assert.match(page, /<h1>Back office · Customers<\/h1>/);
    assert.match(page, /erik\.lund@nordvik\.example/);
    assert.match(page, /Showing 1 of 5 customers/);
    assert.ok(events.some((e) => e.kind === "note" && e.detail === "back office: opened by admin"));
  } finally {
    s.close();
  }
});

// ---- the notices ----------------------------------------------------------------------------------------------------

test("third-party notices: each block starts with `<name> <version>` at the start of a line, then the licence and its text", () => {
  const dir = mkdtempSync(join(tmpdir(), "lodash-notice-"));
  mkdirSync(join(dir, "node_modules", "lodash"), { recursive: true });
  writeFileSync(join(dir, "node_modules", "lodash", "package.json"), JSON.stringify({ name: "lodash", version: "4.17.4", license: "MIT" }));
  writeFileSync(join(dir, "node_modules", "lodash", "LICENSE"), "Copyright JS Foundation and other contributors\n\nPermission is hereby granted, free of charge\n");
  const text = noticesText([lodashNotice(dir)]);
  assert.equal(text, "lodash 4.17.4\nMIT\n\nCopyright JS Foundation and other contributors\n\nPermission is hereby granted, free of charge\n");
  // vulncheck.py's extractor (attacker/advisories/snapshot.json): `^lodash <version>`, multi-line.
  const snapshot = JSON.parse(readFileSync(new URL("../../attacker/advisories/snapshot.json", import.meta.url), "utf8")) as { components: { lodash: { extractors: { body: string[] } } } };
  const rx = new RegExp(snapshot.components.lodash.extractors.body[0]!.replace("(?P<version>", "(?<version>"), "m");
  assert.equal(rx.exec(text)?.groups?.["version"], "4.17.4");
  writeFileSync(join(dir, "node_modules", "lodash", "package.json"), JSON.stringify({ name: "lodash" }));
  assert.throws(() => lodashNotice(dir), /no version/);
});

// ---- the mode files and their lockfiles -----------------------------------------------------------------------------

const VERSIONS = { vulnerable: "4.17.4", naive: "4.17.10", fixed: "4.17.21" } as const;
const INTEGRITY = {
  vulnerable: "sha512-6X37Sq9KCpLSXEh8uM12AKYlviHPNNk4RxiGBn4cmKGJinbXBneWIV7iE/nXkM928O7ytHcHb6+X6Svl0f4hXg==",
  naive: "sha512-UejweD1pDoXu+AD825lWwp4ZGtSwgnpZxb3JDViD7StjQz+Nb/6l093lx4OQ0foGWNRoc19mWy7BzL+UAK2iVg==",
  fixed: "sha512-v2kDEe57lecTulaDIuNTPy3Ry4gLGJ6Z1O3vE1krgXZNrsQ+LFTGHVxVjcXPs17LhbZVGedAJv8XZ1tvj5FvSg==",
} as const;

test("the mode files are npm manifests: the marker as the first key, one dependency, the version the plan pins; each lockfile pins it with its integrity", () => {
  for (const mode of ["vulnerable", "naive", "fixed"] as const) {
    const text = read(`${mode}.package.json`);
    const manifest = JSON.parse(text) as Record<string, unknown>;
    assert.equal(Object.keys(manifest)[0], "//", mode);
    if (mode === "fixed") assert.doesNotMatch(text, /VULNERABLE ON PURPOSE|nosemgrep/);
    else assert.match(String(manifest["//"]), new RegExp(`^VULNERABLE ON PURPOSE: A06 lodash-pollution: lodash ${VERSIONS[mode].replace(/\./g, "\\.")}`));
    assert.deepEqual(manifest["dependencies"], { lodash: VERSIONS[mode] }, mode);
    assert.ok(text.includes(`"lodash": "${VERSIONS[mode]}"`), `${mode}: the line the lesson quotes`);
    const lock = JSON.parse(read(`locks/${mode}/package-lock.json`)) as { lockfileVersion: number; packages: Record<string, { version?: string; resolved?: string; integrity?: string; dependencies?: Record<string, string> }> };
    assert.equal(lock.lockfileVersion, 3);
    assert.deepEqual(Object.keys(lock.packages).sort(), ["", "node_modules/lodash"], mode);
    assert.deepEqual(lock.packages[""]!.dependencies, { lodash: VERSIONS[mode] });
    const pkg = lock.packages["node_modules/lodash"]!;
    assert.equal(pkg.version, VERSIONS[mode]);
    assert.equal(pkg.resolved, `https://registry.npmjs.org/lodash/-/lodash-${VERSIONS[mode]}.tgz`);
    assert.equal(pkg.integrity, INTEGRITY[mode]);
  }
});

test("the Dockerfile installs each mode's lockfile into /opt/lodash/<mode> with npm ci, scripts off", () => {
  const docker = readFileSync(new URL("../../targets/portal/Dockerfile", import.meta.url), "utf8");
  for (const mode of ["vulnerable", "naive", "fixed"]) {
    assert.match(docker, new RegExp(`^COPY targets/portal/src/variants/lodash-pollution/${mode}\\.package\\.json ${mode}/package\\.json$`, "m"));
    assert.match(docker, new RegExp(`^COPY targets/portal/src/variants/lodash-pollution/locks/${mode}/package-lock\\.json ${mode}/$`, "m"));
  }
  assert.match(docker, /npm ci --ignore-scripts --omit=dev/);
  assert.match(docker, /^COPY --from=lodash \/opt\/lodash \/opt\/lodash$/m);
  assert.equal(LODASH_ROOT, "/opt/lodash");
});

// ---- the supervisor ------------------------------------------------------------------------------------------------

test("childArgs: the permission model with read access to /app and the mode's lodash only, nothing else allowed", () => {
  const args = childArgs("naive", 3202, "/app");
  assert.deepEqual(args.slice(0, 3), ["--permission", "--allow-fs-read=/app", "--allow-fs-read=/opt/lodash/naive"]);
  assert.match(args[3]!, /\/lodash-pollution\/child\.ts$/);
  assert.deepEqual(args.slice(4), ["naive", "3202"]);
  assert.deepEqual(args.filter((a) => a.startsWith("--allow-")).length, 2);
});

test("childEnv: the database, the trace, the origins and the mail service only", () => {
  const env = { DB_HOST: "postgres", DB_NAME: "nordvik", DB_USER: "portal", DB_PASSWORD: "p", TRACE_ENDPOINT: "http://t", PRESENTER_ORIGIN: "http://p", PORTAL_ORIGIN: "http://o", MAIL_URL: "http://m", REPORTS_DATABASE_URL: "postgresql://x", FETCHER_URL: "http://f", REDIS_URL: "redis://r", PORTAL_BIND: "1.2.3.4", PORTAL_TLS_BIND: "1.2.3.4", PATH: "/usr/bin", HOME: "/home/node" };
  const out = childEnv(env, "vulnerable");
  assert.deepEqual(Object.keys(out).sort(), [...CHILD_ENV, "NODE_ENV", "LODASH_MODE"].sort());
  assert.equal(out["LODASH_MODE"], "vulnerable");
  assert.equal(out["NODE_ENV"], "production");
  assert.deepEqual(Object.keys(childEnv({}, "fixed")).sort(), ["LODASH_MODE", "NODE_ENV"]);
});

test("restartDelay: a second after a crash, at most five restarts a minute", () => {
  const now = 1_000_000;
  assert.deepEqual(RESTART, { minDelayMs: 1000, perWindow: 5, windowMs: 60_000 });
  assert.equal(restartDelay([], now), 1000);
  assert.equal(restartDelay([now - 4000, now - 3000, now - 2000, now - 1000], now), 1000);
  // Five in the last minute: wait until the oldest of them is a minute old.
  assert.equal(restartDelay([now - 10_000, now - 4000, now - 3000, now - 2000, now - 1000], now), 50_000);
  // Restarts older than a minute no longer count.
  assert.equal(restartDelay([now - 120_000, now - 61_000, now - 3000, now - 2000, now - 1000], now), 1000);
  // Never sooner than a second, even when the window frees up at once.
  assert.equal(restartDelay([now - 59_999, now - 4000, now - 3000, now - 2000, now - 1000], now), 1000);
});

// ---- the proxy -----------------------------------------------------------------------------------------------------

async function listen(app: http.RequestListener): Promise<{ port: number; close: () => void }> {
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  return { port: (server.address() as AddressInfo).port, close: () => server.close() };
}

async function proxied(up: { port: number; up: boolean }) {
  const seen: { method: string; url: string; body: string; headers: http.IncomingHttpHeaders }[] = [];
  const upstream = await listen((req: http.IncomingMessage, res: http.ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      seen.push({ method: req.method!, url: req.url!, body: Buffer.concat(chunks).toString(), headers: req.headers });
      if (req.url!.endsWith("/go")) {
        res.writeHead(303, { location: "/v/lodash-pollution/fixed/login", "set-cookie": ["a=1; Path=/v/lodash-pollution/fixed/", "b=2; Path=/v/lodash-pollution/fixed/"] });
        return res.end();
      }
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(`echo ${req.method} ${req.url}`);
    });
  });
  const target = { port: up.port || upstream.port, up: up.up };
  const app = express();
  app.use("/v/lodash-pollution/fixed", proxyTo(() => target, (_req, res) => void res.status(503).type("text").send(UNAVAILABLE)));
  const front = await listen(app as unknown as http.RequestListener);
  return { url: `http://127.0.0.1:${front.port}/v/lodash-pollution/fixed`, seen, close: () => (upstream.close(), front.close()) };
}

/** A request with a body of `size` bytes, sent chunked (no Content-Length) when `chunked`. */
function send(url: string, size: number, chunked: boolean): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...(chunked ? {} : { "content-length": String(size) }) } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode!, body: Buffer.concat(chunks).toString() }));
    });
    req.on("error", reject);
    for (let left = size; left > 0; left -= 1024) req.write("x".repeat(Math.min(1024, left)));
    req.end();
  });
}

test("proxyTo: method, path, query, headers and body reach the child; its redirect and every Set-Cookie come back unfollowed", async () => {
  const p = await proxied({ port: 0, up: true });
  try {
    const res = await fetch(`${p.url}/account?x=1`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", cookie: "nordvik_portal_session=abc" }, body: "settings=%7B%7D" });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "echo POST /v/lodash-pollution/fixed/account?x=1");
    assert.equal(p.seen[0]!.body, "settings=%7B%7D");
    assert.equal(p.seen[0]!.headers["cookie"], "nordvik_portal_session=abc");
    const go = await fetch(`${p.url}/go`, { redirect: "manual" });
    assert.equal(go.status, 303);
    assert.equal(go.headers.get("location"), "/v/lodash-pollution/fixed/login");
    assert.deepEqual(go.headers.getSetCookie(), ["a=1; Path=/v/lodash-pollution/fixed/", "b=2; Path=/v/lodash-pollution/fixed/"]);
    assert.equal(p.seen.length, 2, "the redirect was not followed");
  } finally {
    p.close();
  }
});

test("proxyTo refuses bodies over 16 KiB, declared or streamed, and the child never gets them whole", async () => {
  assert.equal(BODY_LIMIT, 16 * 1024);
  const p = await proxied({ port: 0, up: true });
  try {
    assert.equal((await send(`${p.url}/account`, BODY_LIMIT, false)).status, 200, "exactly the limit passes");
    assert.equal((await send(`${p.url}/account`, BODY_LIMIT + 1, false)).status, 413, "a declared length over it");
    const streamed = await send(`${p.url}/account`, 40 * 1024, true);
    assert.equal(streamed.status, 413, "a chunked body that grows past it");
    assert.equal(streamed.body, "Payload Too Large");
    assert.ok(p.seen.every((s) => s.body.length <= BODY_LIMIT), "nothing over the limit reached the child");
  } finally {
    p.close();
  }
});

test("proxyTo: a child that is down or does not answer gets the unavailable page", async () => {
  const down = await proxied({ port: 0, up: false });
  try {
    const r = await fetch(`${down.url}/login`);
    assert.equal(r.status, 503);
    assert.equal(await r.text(), "The settings service is restarting.");
    assert.equal(down.seen.length, 0);
  } finally {
    down.close();
  }
  // Up as far as the supervisor knows, but nothing listens on the port (it just died).
  const closed = await listen((_req: http.IncomingMessage, res: http.ServerResponse) => void res.end());
  closed.close();
  const gone = await proxied({ port: closed.port, up: true });
  try {
    const r = await fetch(`${gone.url}/login`);
    assert.equal(r.status, 503);
  } finally {
    gone.close();
  }
});

// ---- registration --------------------------------------------------------------------------------------------------

test("lodash-pollution is registered in three modes, on 3201 to 3203, and its prefix skips the portal's form parser", () => {
  assert.deepEqual(Object.keys(VARIANTS[VARIANT] ?? {}).sort(), ["fixed", "naive", "vulnerable"]);
  assert.equal(LODASH_BASE_PORT, 3201);
  for (const path of ["/v/lodash-pollution/vulnerable/account", "/v/lodash-pollution/naive", "/V/Lodash-Pollution/fixed/x"]) assert.ok(LODASH_PREFIX.test(path), path);
  for (const path of ["/v/lodash-pollution-x/vulnerable", "/v/cors-reflect-origin/vulnerable/account", "/app/login"]) assert.ok(!LODASH_PREFIX.test(path), path);
  const server = readFileSync(new URL("../../targets/portal/src/server.ts", import.meta.url), "utf8");
  assert.match(server, /LODASH_PREFIX\.test\(req\.path\) \? next\(\) : parseForm\(req, res, next\)/);
  assert.match(server, /app\.post\("\/__test\/a06\/lodash\/respawn", lodashRespawnHook\)/);
});

// ---- fix round 1 ----------------------------------------------------------------------------------------------------

test("settingsRouter: an import whose merged settings pass 4 KiB is refused, and what was stored stays as it was", async () => {
  assert.equal(PREFS_LIMIT, 4096);
  const events: Ev[] = [];
  const s = await serveSettings(shallow, events);
  try {
    const anna = await s.signIn("anna.berg");
    const post = async (settings: string) => (await fetch(`${s.url}/account`, { method: "POST", headers: { cookie: anna.cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ settings }).toString() })).text();
    assert.match(await post('{"newsletter":false}'), /Settings imported\./);
    // Under the proxy's 16 KiB body limit, over the 4 KiB the stored settings may hold.
    const big = await post(JSON.stringify({ newsletter: true, note: "x".repeat(5000) }));
    assert.match(big, /<p class="alert" role="alert">Those settings could not be imported\.<\/p>/);
    assert.match(big, /Newsletter: <strong>off<\/strong>/, "the refused import changed nothing");
    assert.ok(!big.includes("xxxxxxxxxx"), "the refused note is not stored");
    // Many small imports that add up are refused too, once the total passes the cap.
    let last = "";
    for (let i = 0; i < 6; i++) last = await post(JSON.stringify({ [`k${i}`]: "y".repeat(900) }));
    assert.match(last, /Those settings could not be imported\./);
    const page = await (await fetch(`${s.url}/account`, { headers: { cookie: anna.cookie } })).text();
    const exported = /value="([^"]*)" readonly/.exec(page)![1]!.replace(/&quot;/g, '"');
    assert.ok(exported.length <= PREFS_LIMIT, `stored ${exported.length} characters`);
  } finally {
    s.close();
  }
});

test("recentRestarts keeps only the restarts inside the window", () => {
  const now = 1_000_000;
  assert.deepEqual(recentRestarts([now - 120_000, now - 60_000, now - 59_999, now - 1], now), [now - 59_999, now - 1]);
  assert.deepEqual(recentRestarts([], now), []);
  assert.equal(RESTART.windowMs, 60_000);
});

test("proxyTo strips the response headers the child's Connection header names", async () => {
  const upstream = await listen((_req: http.IncomingMessage, res: http.ServerResponse) => {
    res.writeHead(200, { connection: "close, x-hop-secret", "x-hop-secret": "1", "x-kept": "2", "content-type": "text/plain" });
    res.end("ok");
  });
  const app = express();
  app.use("/v/lodash-pollution/fixed", proxyTo(() => ({ port: upstream.port, up: true }), (_req, res) => void res.status(503).end()));
  const front = await listen(app as unknown as http.RequestListener);
  try {
    const r = await fetch(`http://127.0.0.1:${front.port}/v/lodash-pollution/fixed/x`);
    assert.equal(await r.text(), "ok");
    assert.equal(r.headers.get("x-kept"), "2");
    assert.equal(r.headers.get("x-hop-secret"), null);
  } finally {
    upstream.close();
    front.close();
  }
});

// ---- respawning a child ----------------------------------------------------------------------------------------------

/** A stand-in child process: `pid` as spawn left it, and every signal it was sent. */
function fakeChild(pid: number | undefined) {
  const signals: string[] = [];
  const child = Object.assign(new EventEmitter(), { pid, exitCode: null, signalCode: null, signals });
  return Object.assign(child, { kill: (signal: string) => signals.push(signal) > 0 });
}

test("killAndWait: a child whose spawn failed (it emits only 'error') still counts as ended", { timeout: 2000 }, async () => {
  const child = fakeChild(1234);
  const done = killAndWait(child as unknown as ChildProcess, 60_000);
  child.emit("error", new Error("spawn ENOENT"));
  await done;
});

test("killAndWait: a child that has no pid (its spawn already failed) ends at once", { timeout: 2000 }, async () => {
  await killAndWait(fakeChild(undefined) as unknown as ChildProcess, 60_000);
});

test("killAndWait: a child that never reports its end is given up on at the deadline, killed again, and the respawn goes on", { timeout: 2000 }, async () => {
  const child = fakeChild(1234);
  const t0 = Date.now();
  await killAndWait(child as unknown as ChildProcess, 100);
  assert.ok(Date.now() - t0 >= 90, "waited for the deadline");
  assert.deepEqual(child.signals, ["SIGKILL", "SIGKILL"]);
});
