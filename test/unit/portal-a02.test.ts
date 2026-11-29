import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import express from "express";
import type { Router } from "express";
import type { AddressInfo } from "node:net";
import type pg from "pg";
import { createPortal } from "../../targets/portal/src/account.ts";
import { A02_VARIANTS } from "../../targets/portal/src/a02/index.ts";
import { appPage } from "../../targets/portal/src/a02/app-page.ts";
import { helpPage } from "../../targets/portal/src/a02/help.ts";
import { prefsPage, roleFromPrefs } from "../../targets/portal/src/a02/prefs.ts";
import type { PrefsCipher } from "../../targets/portal/src/a02/prefs.ts";
import { shareAction, shareFeature } from "../../targets/portal/src/a02/share.ts";
import type { ShareStore } from "../../targets/portal/src/a02/share.ts";
import { store as naiveShareStore } from "../../targets/portal/src/variants/random-share-link/naive.ts";
import { store as fixedShareStore } from "../../targets/portal/src/variants/random-share-link/fixed.ts";
import { tokenApi } from "../../targets/portal/src/a02/token-api.ts";
import type { Claims, TokenScheme } from "../../targets/portal/src/a02/token-api.ts";
import type { PortalDeps } from "../../targets/portal/src/variants/index.ts";
import { VARIANTS } from "../../targets/portal/src/variants/index.ts";

// The A02 portal plumbing (token API, preferences cookie, share links, app and help pages) against a
// stand-in database. No lesson is registered yet: each test builds a variant-like router itself.

process.env["NODE_ENV"] = "test";
const ORIGIN = "http://127.0.0.1:8082";
const BASE = "/v/test-variant/fixed";

// ---- the stand-in database ----------------------------------------------------------------------

const PEOPLE: Record<string, { id: number; username: string; role: string; full_name: string; secret: string }> = {
  "anna.berg": { id: 3, username: "anna.berg", role: "customer", full_name: "Anna Berg", secret: "midsommar-pole-7" }, // secret-scan:allow
  "erik.lund": { id: 2, username: "erik.lund", role: "customer", full_name: "Erik Lund", secret: "lingonberry-2021" }, // secret-scan:allow
  admin: { id: 1, username: "admin", role: "admin", full_name: "Nordvik Administration", secret: "nordvik-admin-demo-only" }, // secret-scan:allow
};
const INVOICES = [
  { id: 1, customer_id: 2, number: "NV-2021-0101", description: "Birch wood cutting board", amount_sek: 548, status: "paid", issued: new Date(2021, 8, 3) },
  { id: 3, customer_id: 2, number: "NV-2021-0187", description: "Lingonberry jam <b>6</b> jars", amount_sek: 414, status: "open", issued: new Date(2021, 10, 20) },
  { id: 6, customer_id: 3, number: "NV-2021-0192", description: "Ceramic coffee mugs, 4", amount_sek: 636, status: "open", issued: new Date(2021, 10, 22) },
];

interface Fake {
  db: pg.Pool;
  shares: Map<string, { scope: string; key: string; invoice_id: number }>;
  /** What ran on a pooled client (db.connect()), in order, and whether each client was released. */
  client: Array<{ sql: string; params: unknown[] }>;
  released: number;
  /** What each release() was given (an error: the pool destroys that client instead of reusing it). */
  releasedWith: unknown[];
  /** When set, a pooled client's statement starting with this throws. */
  failOn?: string;
}

function fakeDb(): Fake {
  const shares = new Map<string, { scope: string; key: string; invoice_id: number }>();
  const reply = (rows: unknown[]) => ({ rows, rowCount: rows.length });
  const ownerOf = (invoiceId: number) => INVOICES.find((i) => i.id === invoiceId)?.customer_id;
  const fake: Fake = { db: undefined as unknown as pg.Pool, shares, client: [], released: 0, releasedWith: [] };
  const db = {
    connect: async () => ({
      query: async (sql: string, params: unknown[] = []) => {
        fake.client.push({ sql, params });
        if (fake.failOn && sql.startsWith(fake.failOn)) throw new Error("connection lost");
        return db.query(sql, params);
      },
      release: (err?: unknown) => {
        fake.released++;
        fake.releasedWith.push(err);
      },
    }),
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes("crypt($2, COALESCE(c.password_hash, $3))")) {
        const p = PEOPLE[String(params[0])];
        return reply(p && p.secret === params[1] ? [{ id: p.id, username: p.username, role: p.role, email: `${p.username}@nordvik.example` }] : []);
      }
      if (sql.includes("FROM customers WHERE username = $1")) {
        const p = PEOPLE[String(params[0])];
        return reply(p ? [{ id: p.id, username: p.username, full_name: p.full_name }] : []);
      }
      if (sql.includes("FROM customers ORDER BY id")) return reply(Object.values(PEOPLE).map((p) => ({ username: p.username, full_name: p.full_name, email: `${p.username}@nordvik.example` })));
      if (sql.includes("FROM invoices WHERE customer_id = $1")) return reply(INVOICES.filter((i) => i.customer_id === params[0]));
      if (sql.includes("FROM invoices WHERE number = $1 AND customer_id = $2")) return reply(INVOICES.filter((i) => i.number === params[0] && i.customer_id === params[1]));
      if (sql.startsWith("INSERT INTO share_links")) {
        const [scope, key, invoice_id] = params as [string, string, number];
        const id = `${scope}\u0000${key}`;
        // The cap counts this scope's links to invoices of the same customer (ADD_SQL's subquery).
        const owner = ownerOf(invoice_id);
        if (shares.has(id) || [...shares.values()].filter((s) => s.scope === scope && ownerOf(s.invoice_id) === owner).length >= 500) return reply([]);
        shares.set(id, { scope, key, invoice_id });
        return reply([{ token_key: key }]);
      }
      if (sql.includes("FROM share_links")) {
        const s = shares.get(`${String(params[0])}\u0000${String(params[1])}`);
        const inv = s && INVOICES.find((i) => i.id === s.invoice_id);
        const owner = inv && Object.values(PEOPLE).find((p) => p.id === inv.customer_id);
        return reply(inv && owner ? [{ ...inv, full_name: owner.full_name }] : []);
      }
      if (sql.includes("count(*)") || sql.includes("SELECT 1")) return reply([{ n: "5" }]);
      return reply([]);
    },
  };
  fake.db = db as unknown as pg.Pool;
  return fake;
}

interface Noted {
  kind: string;
  detail: string;
}
const depsOf = (fake: Fake, notes: Noted[] = []): PortalDeps => ({
  db: fake.db,
  trace: (e) => {
    notes.push({ kind: e.kind, detail: e.detail });
  },
  variant: "test-variant",
  mode: "fixed",
});

const servers: Array<{ close(): void; closeAllConnections?(): void }> = [];
after(() => {
  for (const s of servers) {
    s.closeAllConnections?.();
    s.close();
  }
});

async function serve(router: Router): Promise<string> {
  const app = express();
  app.use(express.urlencoded({ extended: false, limit: "16kb" }));
  app.use(BASE, router);
  app.use((_req, res) => res.status(404).type("html").send("portal 404"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}${BASE}`;
}

async function signIn(url: string, who: string): Promise<string> {
  const res = await fetch(`${url}/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ customer: who, secret: PEOPLE[who]!.secret }) });
  assert.equal(res.status, 303);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]!).join("; ");
}

// ---- test doubles: an ECB cipher (the lesson's flaw, in a test), an HS256 scheme --------------------

function ecbCipher(): PrefsCipher {
  const key = randomBytes(16);
  return {
    seal(plain) {
      const c = createCipheriv("aes-128-ecb", key, null);
      return Buffer.concat([c.update(plain), c.final()]);
    },
    open(sealed) {
      if (sealed.length === 0 || sealed.length % 16 !== 0) return null;
      try {
        const d = createDecipheriv("aes-128-ecb", key, null);
        return Buffer.concat([d.update(sealed), d.final()]);
      } catch {
        return null;
      }
    },
  };
}

const b64 = (b: Buffer | string) => (typeof b === "string" ? Buffer.from(b, "latin1") : b).toString("base64url");
const SECRET = randomBytes(16);
const hs256: TokenScheme = {
  async issue(claims) {
    const data = `${b64(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64(JSON.stringify(claims))}`;
    return `${data}.${b64(createHmac("sha256", SECRET).update(data).digest())}`;
  },
  async verify(token) {
    const [h, p, s] = token.split(".");
    if (!h || !p || !s) return null;
    if (b64(createHmac("sha256", SECRET).update(`${h}.${p}`).digest()) !== s) return null;
    return JSON.parse(Buffer.from(p, "base64url").toString()) as Claims;
  },
};

// ---- roleFromPrefs and the preferences page ---------------------------------------------------------

async function prefsApp(notes: Noted[] = []) {
  const fake = fakeDb();
  const cipher = ecbCipher();
  const deps = depsOf(fake, notes);
  const p = createPortal(deps, { roleOf: roleFromPrefs(cipher) });
  p.router.use(prefsPage(deps, cipher));
  return { url: await serve(p.router), cipher, fake };
}

const cookieValue = (res: Response, name: string): string | undefined =>
  res.headers.getSetCookie().map((c) => c.split(";")[0]!).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);

const admin = async (url: string, cookies: string) => (await fetch(`${url}/admin`, { redirect: "manual", headers: { cookie: cookies } })).status;

test("preferences: Anna's cookie has the lesson's layout, her name starts block 2 and the role comes last", async () => {
  const { url, cipher } = await prefsApp();
  const session = await signIn(url, "anna.berg");
  const res = await fetch(`${url}/preferences`, { headers: { cookie: session } });
  assert.equal(res.status, 200);
  const value = cookieValue(res, "nordvik_prefs");
  assert.ok(value, "a default cookie is issued");
  const plain = cipher.open(Buffer.from(value, "base64url"))!.toString("latin1");
  assert.equal(plain, "v=1&user=anna.berg&lang=sv&name=Anna Berg&role=customer");
  assert.equal(Buffer.byteLength("v=1&user=anna.berg&lang=sv&name="), 32);
  const set = res.headers.getSetCookie().find((c) => c.startsWith("nordvik_prefs="))!;
  assert.match(set, /Path=\/v\/test-variant\/fixed\//);
  assert.match(set, /HttpOnly/);
  assert.match(await res.text(), /Hello, Anna Berg/);
});

test("preferences: the name loses & and = and nothing else, is cut at 40 bytes, and the language is sv or en", async () => {
  const { url, cipher } = await prefsApp();
  const session = await signIn(url, "anna.berg");
  const post = (body: Record<string, string>) => fetch(`${url}/preferences`, { method: "POST", headers: { cookie: session, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
  const open = (res: Response) => cipher.open(Buffer.from(cookieValue(res, "nordvik_prefs")!, "base64url"))!.toString("latin1");
  assert.equal(open(await post({ name: "A&B = C d", lang: "en" })), "v=1&user=anna.berg&lang=en&name=AB  C d&role=customer");
  const long = open(await post({ name: "x".repeat(60), lang: "sv" }));
  assert.equal(long, `v=1&user=anna.berg&lang=sv&name=${"x".repeat(40)}&role=customer`);
  assert.match(open(await post({ name: "Anna", lang: "de" })), /&lang=sv&/);
  const utf = Buffer.from(open(await post({ name: "å".repeat(30), lang: "sv" })), "latin1").toString("utf8");
  assert.ok(utf.includes("å".repeat(20)), "a name is cut at 40 bytes (20 of these), on a character boundary");
  assert.ok(!utf.includes("å".repeat(21)));
  assert.ok(!utf.includes("�"));
});

test("preferences: the greeting is escaped, and a garbled name shows as its latin1 characters, never a 500", async () => {
  const { url, cipher } = await prefsApp();
  const session = await signIn(url, "anna.berg");
  const seal = (s: Buffer) => b64(cipher.seal(s));
  const evil = seal(Buffer.from("v=1&user=anna.berg&lang=sv&name=<img src=x onerror=1>&role=customer"));
  const page = await (await fetch(`${url}/preferences`, { headers: { cookie: `${session}; nordvik_prefs=${evil}` } })).text();
  assert.ok(!page.includes("<img src=x"), "escaped");
  assert.match(page, /Hello, &lt;img src=x onerror=1&gt;/);
  const garbled = seal(Buffer.concat([Buffer.from("v=1&user=anna.berg&lang=sv&name="), Buffer.from([0xff, 0xfe, 0xc3]), Buffer.from("&role=customer")]));
  const res = await fetch(`${url}/preferences`, { headers: { cookie: `${session}; nordvik_prefs=${garbled}` } });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Hello, ÿþÃ/);
  for (const bad of ["!!!", "AAAA", b64(Buffer.alloc(15))]) {
    const r = await fetch(`${url}/preferences`, { headers: { cookie: `${session}; nordvik_prefs=${bad}` } });
    assert.equal(r.status, 200, `cookie ${JSON.stringify(bad)}`);
    assert.match(await r.text(), /Hello, Anna Berg/, "default preferences");
  }
});

test("roleFromPrefs: the back office guard reads the role in the cookie, trimmed, only for the signed-in user", async () => {
  const { url, cipher } = await prefsApp();
  const session = await signIn(url, "anna.berg");
  const sealed = (plain: string) => b64(cipher.seal(Buffer.from(plain, "latin1")));
  const withCookie = (v: string) => `${session}; nordvik_prefs=${v}`;
  assert.equal(await admin(url, session), 303, "a customer without a cookie is sent away");
  assert.equal(await admin(url, withCookie(sealed("v=1&user=anna.berg&lang=sv&name=Anna&role=admin"))), 200);
  assert.equal(await admin(url, withCookie(sealed("v=1&user=anna.berg&lang=sv&name=Anna&role=admin           "))), 200, "trimmed");
  assert.equal(await admin(url, withCookie(sealed("v=1&user=erik.lund&lang=sv&name=Anna&role=admin"))), 303, "another user's cookie");
  assert.equal(await admin(url, withCookie(sealed("v=1&user=anna.berg&lang=sv&name=Anna&role=root"))), 303, "an unknown role");
  assert.equal(await admin(url, withCookie(sealed("v=1&user=anna.berg&lang=sv&name=Anna&role=customer"))), 303);
  // Review focus 2: nothing a cookie can hold makes the guard throw or answer 500.
  const good = cipher.seal(Buffer.from("v=1&user=anna.berg&lang=sv&name=Anna&role=admin"));
  const flipped = Buffer.from(good);
  flipped[good.length - 1] = flipped[good.length - 1]! ^ 1;
  const flippedFirst = Buffer.from(good);
  flippedFirst[5] = flippedFirst[5]! ^ 1;
  const bad = ["!!!not base64url", b64(good).slice(0, -2), b64(Buffer.alloc(15, 1)), b64(Buffer.alloc(16, 0xff)), b64(flipped), b64(flippedFirst), "%ZZ", "a".repeat(5000)];
  for (const v of bad) {
    const status = await admin(url, withCookie(v));
    assert.equal(status, 303, `cookie ${v.slice(0, 20)}…`);
  }
  assert.equal(await admin(url, withCookie(b64(good))), 200, "and the good one still works");
});

test("roleFromPrefs never throws, whatever the cipher does", async () => {
  const fake = fakeDb();
  const throwing: PrefsCipher = {
    seal: () => Buffer.alloc(16),
    open: () => {
      throw new Error("boom");
    },
  };
  const deps = depsOf(fake);
  const p = createPortal(deps, { roleOf: roleFromPrefs(throwing) });
  const url = await serve(p.router);
  const session = await signIn(url, "anna.berg");
  assert.equal(await admin(url, `${session}; nordvik_prefs=AAAAAAAAAAAAAAAAAAAAAA`), 303);
});

test("createPortal's back office guard is unchanged without roleOf", async () => {
  const fake = fakeDb();
  const p = createPortal(depsOf(fake));
  const url = await serve(p.router);
  assert.equal(await admin(url, await signIn(url, "anna.berg")), 303);
  assert.equal(await admin(url, await signIn(url, "admin")), 200);
});

// ---- the token API and the Try it console -------------------------------------------------------------

async function apiApp(opts: { cookie?: boolean } = {}, notes: Noted[] = []) {
  const fake = fakeDb();
  const deps = depsOf(fake, notes);
  const p = createPortal(deps);
  p.router.use(tokenApi(deps, hs256, opts));
  return { url: await serve(p.router), fake };
}

const json = (url: string, body: unknown, headers: Record<string, string> = {}) => fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

test("token API: a form or JSON sign-in returns a token with the R9 claims", async () => {
  const { url } = await apiApp();
  const asJson = await json(`${url}/api/v2/token`, { username: "erik.lund", password: PEOPLE["erik.lund"]!.secret });
  assert.equal(asJson.status, 200);
  const { token } = (await asJson.json()) as { token: string };
  const claims = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as Claims;
  assert.equal(claims.sub, "erik.lund");
  assert.equal(claims.role, "customer");
  assert.equal(claims.iss, "nordvik-portal");
  assert.equal(claims.aud, "nordvik-app");
  assert.equal(claims.exp - claims.iat, 3600);
  assert.ok(Math.abs(claims.iat - Date.now() / 1000) < 10);
  const asForm = await fetch(`${url}/api/v2/token`, { method: "POST", body: new URLSearchParams({ username: "admin", password: PEOPLE["admin"]!.secret }) });
  assert.equal(asForm.status, 200);
  const adminToken = ((await asForm.json()) as { token: string }).token;
  assert.equal((JSON.parse(Buffer.from(adminToken.split(".")[1]!, "base64url").toString()) as Claims).role, "admin");
  for (const bad of [{ username: "erik.lund", password: "nope" }, { username: "nobody", password: "x" }, {}, { username: 5, password: ["x"] }]) {
    const r = await json(`${url}/api/v2/token`, bad);
    assert.equal(r.status, 401);
    assert.deepEqual(await r.json(), { error: "invalid credentials" });
  }
  const malformed = await fetch(`${url}/api/v2/token`, { method: "POST", headers: { "content-type": "application/json" }, body: "{not json" });
  assert.equal(malformed.status, 400);
});

test("token API: invoices belong to the bearer, the customer list is for admins, every refusal reads alike", async () => {
  const { url } = await apiApp();
  const tokenOf = async (who: string) => ((await (await json(`${url}/api/v2/token`, { username: who, password: PEOPLE[who]!.secret })).json()) as { token: string }).token;
  const get = (path: string, token?: string) => fetch(`${url}/api/v2/${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  const erik = await tokenOf("erik.lund");
  const list = (await (await get("invoices", erik)).json()) as { invoices: Array<{ number: string; date: string; amount_sek: number; status: string }> };
  assert.deepEqual(list.invoices.map((i) => i.number).sort(), ["NV-2021-0101", "NV-2021-0187"]);
  assert.equal(list.invoices.find((i) => i.number === "NV-2021-0187")?.date, "2021-11-20");
  const denied = await get("admin/customers", erik);
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), { error: "admins only" });
  const customers = (await (await get("admin/customers", await tokenOf("admin"))).json()) as { customers: Array<{ username: string; name: string; email: string }> };
  assert.ok(customers.customers.some((c) => c.username === "anna.berg" && c.name === "Anna Berg"));
  // 401: the same body and headers for a missing, a malformed and a badly signed token (and for a sub that is no customer).
  const [h, p] = erik.split(".");
  const ghost = await hs256.issue({ sub: "ghost", role: "admin", iat: 1, exp: 9999999999, iss: "nordvik-portal", aud: "nordvik-app" });
  const refusals = await Promise.all([get("invoices"), get("invoices", "garbage"), get("invoices", `${h}.${p}.AAAA`), get("invoices", ghost), get("admin/customers", "a.b"), fetch(`${url}/api/v2/invoices`, { headers: { authorization: "Basic abc" } })]);
  const seen = new Set<string>();
  for (const r of refusals) {
    assert.equal(r.status, 401);
    seen.add(await r.text());
  }
  assert.deepEqual([...seen], ['{"error":"invalid token"}']);
  assert.equal(new Set(refusals.map((r) => r.headers.get("www-authenticate") ?? "")).size, 1);
});

test("token API: a scheme that throws is a 401, not a 500", async () => {
  const fake = fakeDb();
  const deps = depsOf(fake);
  const p = createPortal(deps);
  p.router.use(
    tokenApi(deps, {
      issue: hs256.issue,
      verify: async () => {
        throw new Error("boom");
      },
    }),
  );
  const url = await serve(p.router);
  const r = await fetch(`${url}/api/v2/invoices`, { headers: { authorization: "Bearer a.b.c" } });
  assert.equal(r.status, 401);
  assert.equal(await r.text(), '{"error":"invalid token"}');
});

test("token API with cookie: the session route sets an HttpOnly, SameSite=Strict cookie, and the API reads that, not a bearer", async () => {
  const { url } = await apiApp({ cookie: true });
  const res = await json(`${url}/api/v2/session`, { username: "erik.lund", password: PEOPLE["erik.lund"]!.secret }, { origin: ORIGIN });
  assert.equal(res.status, 200);
  const set = res.headers.getSetCookie().find((c) => c.startsWith("nordvik_app_token="))!;
  assert.ok(set);
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=Strict/);
  assert.match(set, /Path=\/v\/test-variant\/fixed\//);
  assert.ok(!/Secure/i.test(set), "plain HTTP: no Secure flag, said in the lesson");
  assert.ok(!(await res.text()).includes(set.split(";")[0]!.split("=")[1]!), "the token is not in the body");
  const cookie = set.split(";")[0]!;
  const ok = await fetch(`${url}/api/v2/invoices`, { headers: { cookie } });
  assert.equal(ok.status, 200);
  assert.equal((await json(`${url}/api/v2/token`, { username: "erik.lund", password: PEOPLE["erik.lund"]!.secret })).status, 404, "cookie mode has no token endpoint: no token reaches a page");
  const bearer = cookie.slice("nordvik_app_token=".length);
  assert.equal((await fetch(`${url}/api/v2/invoices`, { headers: { authorization: `Bearer ${bearer}` } })).status, 401, "a bearer is not read in cookie mode");
  assert.equal((await fetch(`${url}/api/v2/invoices`, { headers: { cookie: "nordvik_app_token=garbage" } })).status, 401);
  const out = await fetch(`${url}/api/v2/logout`, { method: "POST", headers: { cookie, origin: ORIGIN } });
  assert.match(out.headers.getSetCookie().join("\n"), /nordvik_app_token=;/);
  // Without the cookie flag there is no session route.
  const plain = await apiApp();
  assert.equal((await json(`${plain.url}/api/v2/session`, { username: "erik.lund", password: PEOPLE["erik.lund"]!.secret })).status, 404);
});

test("Try it: the console renders its parts, pre-fills nordvik_try_token escaped and clears it in the same response", async () => {
  const { url } = await apiApp();
  const empty = await fetch(`${url}/api`);
  assert.equal(empty.status, 200);
  const page = await empty.text();
  assert.match(page, new RegExp(`<main[^>]* data-api="${BASE}/api/v2/"`));
  assert.match(page, /data-token=""/);
  for (const id of ["token", "jwt-header", "jwt-claims", "get-invoices", "get-customers", "api-status"]) assert.ok(page.includes(`id="${id}"`), id);
  assert.match(page, /<textarea id="token"[^>]*autocomplete="off"/);
  assert.match(page, /class="masked"/);
  assert.ok(!/type="password"/.test(page));
  assert.ok(!/<script>/.test(page), "no inline scripts");
  assert.equal(empty.headers.getSetCookie().length, 0, "no cookie, nothing to clear");
  const evil = '"><script>alert(1)</script>';
  const res = await fetch(`${url}/api`, { headers: { cookie: `nordvik_try_token=${evil}` } });
  const body = await res.text();
  assert.ok(!body.includes("<script>alert"), "escaped");
  assert.match(body, /&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  const clear = res.headers.getSetCookie().find((c) => c.startsWith("nordvik_try_token="))!;
  assert.match(clear, /Max-Age=0/);
  assert.match(clear, /Path=\/v\/test-variant\/fixed\//);
  const real = await hs256.issue({ sub: "erik.lund", role: "customer", iat: 1, exp: 2, iss: "x", aud: "y" });
  const filled = await (await fetch(`${url}/api`, { headers: { cookie: `nordvik_try_token=${real}` } })).text();
  assert.ok(filled.includes(`data-token="${real}"`));
  assert.ok(filled.includes(`>${real}</textarea>`));
  // The API itself never reads that cookie.
  assert.equal((await fetch(`${url}/api/v2/invoices`, { headers: { cookie: `nordvik_try_token=${real}` } })).status, 401);
});

// ---- the browser scripts, run against a stub DOM --------------------------------------------------------

class El {
  textContent = "";
  value = "";
  className = "";
  id = "";
  dataset: Record<string, string> = {};
  children: El[] = [];
  listeners: Record<string, Array<(e: unknown) => unknown>> = {};
  attrs: Record<string, string> = {};
  [key: string]: unknown;
  addEventListener(type: string, fn: (e: unknown) => unknown) {
    (this.listeners[type] ??= []).push(fn);
  }
  async fire(type: string): Promise<void> {
    for (const fn of this.listeners[type] ?? []) await fn({ preventDefault() {}, target: this });
  }
  append(...kids: El[]) {
    this.children.push(...kids);
  }
  appendChild(kid: El) {
    this.children.push(kid);
    return kid;
  }
  replaceChildren(...kids: El[]) {
    this.children = kids;
  }
  setAttribute(k: string, v: string) {
    this.attrs[k] = v;
  }
  /** All text below this element, cells separated by "|". */
  get text(): string {
    return [this.textContent, ...this.children.map((c) => c.text)].filter(Boolean).join("|");
  }
}

function stubDocument(ids: string[], main: Record<string, string>) {
  const els = new Map<string, El>();
  for (const id of ids) {
    const e = new El();
    e.id = id;
    els.set(id, e);
  }
  const mainEl = new El();
  mainEl.dataset = main;
  const document = {
    getElementById: (id: string) => els.get(id) ?? null,
    querySelector: (sel: string) => (sel === "main" ? mainEl : null),
    createElement: () => new El(),
  };
  return { document, els };
}

function runScript(file: string, globals: Record<string, unknown>): void {
  const code = readFileSync(new URL(`../../targets/portal/src/public/a02/${file}`, import.meta.url), "utf8");
  vm.runInNewContext(code, { atob, TextDecoder, JSON, Uint8Array, Math, Promise, encodeURIComponent, decodeURIComponent, URLSearchParams, console, ...globals });
}

const TRY_IDS = ["token", "jwt-header", "jwt-claims", "api-status", "result", "get-invoices", "get-customers", "token-form", "try-user", "try-secret"];

test("try-it.js decodes a token and says Not a JSON Web Token for anything else", async () => {
  const { document, els } = stubDocument(TRY_IDS, { api: `${BASE}/api/v2/`, token: "", signIn: "token" });
  runScript("try-it.js", {
    document,
    fetch: async () => {
      throw new Error("no network in this test");
    },
  });
  const box = els.get("token")!;
  const input = async (v: string) => {
    box.value = v;
    await box.fire("input");
  };
  const header = els.get("jwt-header")!;
  const claims = els.get("jwt-claims")!;
  await input("aaa.bbb");
  assert.equal(header.textContent, "Not a JSON Web Token");
  assert.equal(claims.textContent, "Not a JSON Web Token");
  await input(`${b64("not json")}.${b64("also not")}.sig`);
  assert.equal(header.textContent, "Not a JSON Web Token");
  await input("%%%.%%%.%%%");
  assert.equal(claims.textContent, "Not a JSON Web Token");
  await input(`${b64("[1]")}.${b64("3")}.`);
  assert.equal(header.textContent, "Not a JSON Web Token", "JSON that is not an object");
  await input(`${b64(JSON.stringify({ alg: "none" }))}.${b64(JSON.stringify({ sub: "erik.lund", role: "customer" }))}.`);
  assert.match(header.textContent, /"alg": "none"/);
  assert.match(claims.textContent, /"sub": "erik.lund"/);
  await input("");
  assert.equal(header.textContent, "");
});

test("try-it.js shows the status and the portal's tables, as text", async () => {
  const calls: Array<{ url: string; auth?: string }> = [];
  const answers: Record<string, { status: number; body: unknown }> = {
    invoices: {
      status: 200,
      body: {
        invoices: [
          { number: "NV-2021-0187", date: "2021-11-20", amount_sek: 1414, status: "open" },
          { number: "<b>x</b>", date: "d", amount_sek: 1, status: "paid" },
        ],
      },
    },
    "admin/customers": { status: 403, body: { error: "admins only" } },
  };
  const fetchStub = async (url: string, init?: { headers?: Record<string, string> }) => {
    const path = url.slice(`${BASE}/api/v2/`.length);
    calls.push({ url, auth: init?.headers?.["Authorization"] });
    const a = answers[path]!;
    return { status: a.status, statusText: "", text: async () => JSON.stringify(a.body) };
  };
  const { document, els } = stubDocument(TRY_IDS, { api: `${BASE}/api/v2/`, token: "tok", signIn: "token" });
  els.get("token")!.value = "tok";
  runScript("try-it.js", { document, fetch: fetchStub });
  await els.get("get-invoices")!.fire("click");
  assert.equal(els.get("api-status")!.textContent, "200 OK");
  assert.equal(calls[0]!.auth, "Bearer tok");
  const text = els.get("result")!.text;
  assert.match(text, /Invoice\|Date\|Amount\|Status/);
  assert.match(text, /NV-2021-0187\|2021-11-20\|1 414 SEK\|open/);
  assert.ok(text.includes("<b>x</b>"), "markup stays text");
  await els.get("get-customers")!.fire("click");
  assert.equal(els.get("api-status")!.textContent, "403 Forbidden");
  assert.match(els.get("result")!.text, /"error": "admins only"/);
});

test("app.js keeps the token in exactly the configured place", async () => {
  const run = async (store: "local" | "session" | "cookie") => {
    const local = new Map<string, string>();
    const session = new Map<string, string>();
    const touched: string[] = [];
    const mk = (name: string, m: Map<string, string>) => ({
      getItem: (k: string) => (touched.push(`${name}.get`), m.get(k) ?? null),
      setItem: (k: string, v: string) => (touched.push(`${name}.set`), void m.set(k, v)),
      removeItem: (k: string) => (touched.push(`${name}.remove`), void m.delete(k)),
    });
    const { document, els } = stubDocument(["app-login", "login-error", "login-user", "login-secret"], { tokenStore: store, scope: "test-variant/fixed", api: `${BASE}/api/v2/`, next: `${BASE}/app` });
    const posts: string[] = [];
    let went = "";
    runScript("app.js", {
      document,
      localStorage: mk("local", local),
      sessionStorage: mk("session", session),
      location: { assign: (u: string) => void (went = u), replace: (u: string) => void (went = u) },
      fetch: async (url: string) => {
        posts.push(url);
        return { ok: true, status: 200, json: async () => (store === "cookie" ? { ok: true } : { token: "the.token.value" }), text: async () => "" };
      },
    });
    els.get("login-user")!.value = "erik.lund";
    els.get("login-secret")!.value = "x";
    await els.get("app-login")!.fire("submit");
    return { local, session, touched, posts, went };
  };
  const l = await run("local");
  assert.deepEqual([...l.local], [["nordvik_token:test-variant/fixed", "the.token.value"]]);
  assert.equal(l.session.size, 0);
  assert.ok(l.touched.every((t) => t.startsWith("local.")));
  assert.deepEqual(l.posts, [`${BASE}/api/v2/token`]);
  assert.equal(l.went, `${BASE}/app`);
  const s = await run("session");
  assert.deepEqual([...s.session], [["nordvik_token:test-variant/fixed", "the.token.value"]]);
  assert.equal(s.local.size, 0);
  assert.ok(s.touched.every((t) => t.startsWith("session.")));
  const c = await run("cookie");
  assert.equal(c.local.size + c.session.size, 0);
  assert.deepEqual(c.touched, [], "a cookie-mode app touches no storage");
  assert.deepEqual(c.posts, [`${BASE}/api/v2/session`]);
  assert.equal(c.went, `${BASE}/app`);
});

test("help.js writes the term from the fragment as HTML (the marked flaw, R11)", () => {
  const { document, els } = stubDocument(["results", "help-form", "help-q"], {});
  runScript("help.js", { document, location: { hash: "#q=%3Cb%3Ehi%3C%2Fb%3E" }, window: { addEventListener() {} } });
  assert.equal(els.get("results")!["innerHTML"], "No results for <b>hi</b>");
  const none = stubDocument(["results", "help-form", "help-q"], {});
  runScript("help.js", { document: none.document, location: { hash: "" }, window: { addEventListener() {} } });
  assert.ok(!String(none.els.get("results")!["innerHTML"] ?? "").includes("No results for"));
  const js = readFileSync(new URL("../../targets/portal/src/public/a02/help.js", import.meta.url), "utf8");
  assert.ok(js.split("\n").slice(0, 3).some((l) => l === "// VULNERABLE ON PURPOSE: A02 token-in-localstorage"));
  assert.match(readFileSync(new URL("../../targets/portal/src/a02/help.ts", import.meta.url), "utf8"), /^\/\/ VULNERABLE ON PURPOSE: A02 token-in-localstorage\n/);
});

// ---- share links -------------------------------------------------------------------------------------------

async function shareApp(opts: { next?: () => string; ttlDays?: number; store?: ShareStore } = {}, notes: Noted[] = []) {
  const fake = fakeDb();
  const deps = depsOf(fake, notes);
  let n = 0;
  const p = createPortal(deps, { invoiceAction: shareAction });
  p.router.use(shareFeature(deps, opts.next ?? (() => `abcd${String(n++).padStart(4, "0")}`), opts.store ?? { key: (t) => t, source: "randomBytes(2)", ...(opts.ttlDays ? { ttlDays: opts.ttlDays } : {}) }));
  return { url: await serve(p.router), fake };
}

const post = (url: string, cookie: string, extra: Record<string, string> = {}) => fetch(url, { method: "POST", redirect: "manual", headers: { cookie, origin: ORIGIN, ...extra } });

test("share: the invoices page has a Share button in each row, and the button makes a link and notes it", async () => {
  const notes: Noted[] = [];
  const { url, fake } = await shareApp({}, notes);
  const erik = await signIn(url, "erik.lund");
  const invoices = await (await fetch(`${url}/invoices`, { headers: { cookie: erik } })).text();
  const row = invoices.split("<tr>").find((r) => r.includes("NV-2021-0187"))!;
  assert.match(row, /<button[^>]*aria-label="Share with your accountant"[^>]*>Share<\/button>/);
  assert.match(row, new RegExp(`action="${BASE}/invoices/NV-2021-0187/share"`));
  const res = await post(`${url}/invoices/NV-2021-0187/share`, erik);
  assert.equal(res.status, 200);
  const page = await res.text();
  assert.match(page, /Share link:/);
  assert.equal(/data-share-link>([0-9a-f]+)</.exec(page)?.[1], "abcd0000");
  assert.ok(page.includes(`${ORIGIN}${BASE}/share/<span data-share-link>abcd0000</span>`));
  assert.ok(notes.some((n) => n.kind === "note" && n.detail === "share link from randomBytes(2): abcd0000"));
  assert.equal(fake.shares.size, 1);
  // Only the customer's own invoices: Anna's invoice is Erik's 404.
  assert.equal((await post(`${url}/invoices/NV-2021-0192/share`, erik)).status, 404);
  assert.equal((await post(`${url}/invoices/NV-2021-0187/share`, "")).status, 303, "a sign-in is needed");
  assert.equal((await post(`${url}/invoices/NV-2021-0187/share`, erik, { origin: "http://evil.example" })).status, 403, "a foreign Origin");
  assert.equal((await post(`${url}/invoices/..%2F..%2Fx/share`, erik)).status, 404);
});

test("share: a public link opens the invoice without a sign-in, escaped; anything else is the 404 page", async () => {
  const notes: Noted[] = [];
  const { url } = await shareApp({}, notes);
  const erik = await signIn(url, "erik.lund");
  await post(`${url}/invoices/NV-2021-0187/share`, erik);
  const res = await fetch(`${url}/share/abcd0000`);
  assert.equal(res.status, 200);
  const page = await res.text();
  assert.match(page, /Shared invoice NV-2021-0187 · Erik Lund/);
  assert.ok(!page.includes("<b>6</b>"), "the invoice text is escaped");
  assert.match(page, /Lingonberry jam &lt;b&gt;6&lt;\/b&gt; jars/);
  assert.ok(notes.some((n) => n.detail === "share link opened: abcd0000 → NV-2021-0187"));
  for (const bad of ["ffff0000", "a".repeat(129), "%00", "x'y", "..%2f", "a%20b"]) {
    const r = await fetch(`${url}/share/${bad}`);
    assert.equal(r.status, 404, bad);
    assert.match(await r.text(), /This link is not valid or has expired\./);
  }
});

test("share: a token whose key exists is drawn again, up to 5 times, then 503", async () => {
  const draws: string[] = [];
  const seq = ["aaaa", "aaaa", "aaaa", "bbbb"];
  const { url } = await shareApp({
    next: () => {
      const t = seq[draws.length] ?? "cccc";
      draws.push(t);
      return t;
    },
  });
  const erik = await signIn(url, "erik.lund");
  assert.equal((await post(`${url}/invoices/NV-2021-0187/share`, erik)).status, 200);
  const second = await post(`${url}/invoices/NV-2021-0101/share`, erik);
  assert.equal(second.status, 200);
  assert.match(await second.text(), /data-share-link>bbbb</);
  assert.deepEqual(draws, ["aaaa", "aaaa", "aaaa", "bbbb"]);
  const calls: number[] = [];
  const stuck = await shareApp({ next: () => (calls.push(1), "dead") });
  const e2 = await signIn(stuck.url, "erik.lund");
  assert.equal((await post(`${stuck.url}/invoices/NV-2021-0187/share`, e2)).status, 200);
  const refused = await post(`${stuck.url}/invoices/NV-2021-0101/share`, e2);
  assert.equal(refused.status, 503);
  assert.equal(calls.length, 1 + 5);
  assert.ok(!(await refused.text()).includes("dead"), "a refusal page carries no token");
});

test("random-share-link naive: a token collision is drawn again, and the note names the token it kept", async () => {
  const notes: Noted[] = [];
  const seq = ["0a0a", "0a0a", "b1b1"];
  let i = 0;
  const { url, fake } = await shareApp({ next: () => seq[i++] ?? "ffff", store: naiveShareStore }, notes);
  const anna = await signIn(url, "anna.berg");
  assert.match(await (await post(`${url}/invoices/NV-2021-0192/share`, anna)).text(), /data-share-link>0a0a</);
  const second = await post(`${url}/invoices/NV-2021-0192/share`, anna);
  assert.equal(second.status, 200);
  assert.match(await second.text(), /data-share-link>b1b1</);
  assert.equal(i, 3, "the repeat was drawn again once");
  assert.deepEqual([...fake.shares.values()].map((s) => s.key), ["0a0a", "b1b1"]);
  assert.deepEqual(notes.filter((n) => n.detail.startsWith("share link from")).map((n) => n.detail), ["share link from randomBytes(2): 0a0a", "share link from randomBytes(2): b1b1"]);
});

test("random-share-link fixed: the trace says a link was issued and opened, and never carries the token", async () => {
  const notes: Noted[] = [];
  const { url } = await shareApp({ next: () => "SECRETtokenSECRETtoken01", store: fixedShareStore }, notes);
  const erik = await signIn(url, "erik.lund");
  const page = await (await post(`${url}/invoices/NV-2021-0187/share`, erik)).text();
  assert.match(page, /data-share-link>SECRETtokenSECRETtoken01</, "Erik's page still shows his link");
  assert.equal((await fetch(`${url}/share/SECRETtokenSECRETtoken01`)).status, 200);
  const details = notes.map((n) => n.detail);
  assert.ok(details.includes("share link issued (randomBytes(16), token not logged)"), details.join("|"));
  assert.ok(details.includes("share link opened → NV-2021-0187"), details.join("|"));
  assert.ok(!details.some((d) => d.includes("SECRETtoken")), "no note carries the token");
});

test("share: the cap is per scope and customer, and each insert runs in a transaction under the customer's advisory lock", async () => {
  const { url, fake } = await shareApp();
  // Erik (customer 2) already has 500 links in this scope: his next one is the busy page, Anna's still works.
  for (let i = 0; i < 500; i++) fake.shares.set(`test-variant/fixed\u0000full${i}`, { scope: "test-variant/fixed", key: `full${i}`, invoice_id: 3 });
  const erik = await signIn(url, "erik.lund");
  assert.equal((await post(`${url}/invoices/NV-2021-0187/share`, erik)).status, 503);
  fake.client.length = 0;
  const anna = await signIn(url, "anna.berg");
  const res = await post(`${url}/invoices/NV-2021-0192/share`, anna);
  assert.equal(res.status, 200);
  assert.deepEqual(fake.client.map((c) => c.sql.split(/\s+/).slice(0, 2).join(" ")), ["BEGIN", "SET LOCAL", "SELECT pg_advisory_xact_lock(hashtext($1::text),", "INSERT INTO", "COMMIT"]);
  assert.deepEqual(fake.client[2]!.params, ["test-variant/fixed", 3], "the lock is the scope and the customer");
  assert.equal(fake.released, 2, "every client goes back to the pool");
  assert.deepEqual(fake.releasedWith, [undefined, undefined], "a healthy client is reused");
});

test("share: a failed statement rolls back and releases the client with the error, so the pool drops it; the answer is a 500", async () => {
  const { url, fake } = await shareApp();
  fake.failOn = "INSERT INTO share_links";
  const anna = await signIn(url, "anna.berg");
  const res = await post(`${url}/invoices/NV-2021-0192/share`, anna);
  assert.equal(res.status, 500);
  assert.deepEqual(fake.client.map((c) => c.sql.split(/\s+/)[0]), ["BEGIN", "SET", "SELECT", "INSERT", "ROLLBACK"]);
  assert.equal(fake.client[1]!.sql, "SET LOCAL lock_timeout = '5s'");
  assert.equal(fake.releasedWith.length, 1);
  assert.ok(fake.releasedWith[0] instanceof Error, "release(err)");
  assert.equal(fake.shares.size, 0);
});

// ---- the app page, the help page, the registry ---------------------------------------------------------------

test("app pages: the login and the app carry the configured store; the help page loads help.js", async () => {
  for (const store of ["local", "session", "cookie"] as const) {
    const fake = fakeDb();
    const deps = depsOf(fake);
    const p = createPortal(deps);
    p.router.use(appPage(deps, store));
    p.router.use(helpPage(deps));
    const url = await serve(p.router);
    const login = await (await fetch(`${url}/app/login`)).text();
    assert.match(login, new RegExp(`data-token-store="${store}"`));
    assert.match(login, /id="app-login"/);
    assert.match(login, /name="customer"/);
    assert.match(login, /name="secret"[^>]*class="masked"|class="masked"[^>]*name="secret"/);
    assert.ok(login.includes('src="/static/a02/app.js"'));
    const app = await (await fetch(`${url}/app`)).text();
    assert.match(app, new RegExp(`data-token-store="${store}"`));
    assert.ok(app.includes(`data-api="${BASE}/api/v2/"`));
    const help = await (await fetch(`${url}/help`)).text();
    assert.ok(help.includes('src="/static/a02/help.js"'));
    assert.match(help, /id="results"/);
    assert.ok(!/<script>/.test(login + app + help), "no inline scripts");
  }
});

test("registry: A02_VARIANTS is spread into the portal's VARIANTS", () => {
  assert.equal(typeof A02_VARIANTS, "object");
  for (const id of Object.keys(A02_VARIANTS)) assert.ok(id in VARIANTS, id);
});

test("R12: no portal source but random-share-link/vulnerable.ts calls Math.random", () => {
  const root = new URL("../../targets/portal/src/", import.meta.url).pathname;
  const hits: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|js)$/.test(name) && readFileSync(path, "utf8").includes("Math.random")) hits.push(path.slice(root.length));
    }
  };
  walk(root);
  assert.deepEqual(hits, ["variants/random-share-link/vulnerable.ts"], "Math.random only in the lesson's own generator");
});

// ---- fix round 1 ----------------------------------------------------------------------------------------------

test("token API: the plumbing checks exp itself, whatever the mode's verify accepts", async () => {
  const lax: TokenScheme = { issue: hs256.issue, verify: async (t) => JSON.parse(Buffer.from(t.split(".")[1]!, "base64url").toString()) as Claims };
  const fake = fakeDb();
  const deps = depsOf(fake);
  const p = createPortal(deps);
  p.router.use(tokenApi(deps, lax));
  const url = await serve(p.router);
  const now = Math.floor(Date.now() / 1000);
  const tok = (claims: object) => forge(claims);
  const forge = (c: object) => `${b64("{}")}.${b64(JSON.stringify(c))}.x`;
  const base = { sub: "erik.lund", role: "customer", iat: now - 10, iss: "nordvik-portal", aud: "nordvik-app" };
  const get = (t: string) => fetch(`${url}/api/v2/invoices`, { headers: { authorization: `Bearer ${t}` } });
  assert.equal((await get(tok({ ...base, exp: now + 60 }))).status, 200);
  for (const exp of [now - 1, now, undefined, "9999999999", null]) {
    const r = await get(tok({ ...base, exp }));
    assert.equal(r.status, 401, String(exp));
    assert.equal(await r.text(), '{"error":"invalid token"}');
  }
});

test("token API: a status-less error is a 500, a client error keeps its status", async () => {
  const fake = fakeDb();
  const deps = depsOf(fake);
  const p = createPortal(deps);
  p.router.use(tokenApi(deps, hs256));
  const url = await serve(p.router);
  const big = await fetch(`${url}/api/v2/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "x".repeat(6000) }) });
  assert.equal(big.status, 413);
  // A database that fails inside the API is a 500, not a 400 and not a stack trace.
  const down = { ...deps, db: { query: async () => { throw new Error("db down"); } } as unknown as pg.Pool };
  const q = createPortal(down);
  q.router.use(tokenApi(down, hs256));
  const downUrl = await serve(q.router);
  const r = await json(`${downUrl}/api/v2/token`, { username: "erik.lund", password: "x" });
  assert.equal(r.status, 500);
  assert.deepEqual(await r.json(), { error: "server error" });
});

test("cookie-mode session and logout refuse a foreign or null Origin; preferences and share do too", async () => {
  const { url } = await apiApp({ cookie: true });
  const creds = { username: "erik.lund", password: PEOPLE["erik.lund"]!.secret };
  for (const origin of ["http://evil.example", "null"]) {
    assert.equal((await json(`${url}/api/v2/session`, creds, { origin })).status, 403, origin);
    assert.equal((await fetch(`${url}/api/v2/logout`, { method: "POST", headers: { origin } })).status, 403, origin);
  }
  assert.equal((await json(`${url}/api/v2/session`, creds, { origin: ORIGIN })).status, 200);
  const prefs = await prefsApp();
  const s = await signIn(prefs.url, "anna.berg");
  for (const origin of ["http://evil.example", "null"]) {
    const r = await fetch(`${prefs.url}/preferences`, { method: "POST", headers: { cookie: s, origin, "content-type": "application/x-www-form-urlencoded" }, body: "name=x&lang=en" });
    assert.equal(r.status, 403, origin);
  }
  const share = await shareApp();
  const e = await signIn(share.url, "erik.lund");
  assert.equal((await post(`${share.url}/invoices/NV-2021-0187/share`, e, { origin: "null" })).status, 403);
});

test("Fixed requires the exact Origin on every state-changing A02 portal POST: none is a 403; Vulnerable and Naive let a missing one through", async () => {
  const creds = { username: "erik.lund", password: PEOPLE["erik.lund"]!.secret };
  const api = await apiApp({ cookie: true });
  assert.equal((await json(`${api.url}/api/v2/session`, creds)).status, 403, "session without Origin");
  assert.equal((await fetch(`${api.url}/api/v2/logout`, { method: "POST" })).status, 403, "logout without Origin");
  const prefs = await prefsApp();
  const s = await signIn(prefs.url, "anna.berg");
  const noOrigin = await fetch(`${prefs.url}/preferences`, { method: "POST", headers: { cookie: s, "content-type": "application/x-www-form-urlencoded" }, body: "name=x&lang=en" });
  assert.equal(noOrigin.status, 403, "preferences without Origin");
  const share = await shareApp();
  const e = await signIn(share.url, "erik.lund");
  assert.equal((await fetch(`${share.url}/invoices/NV-2021-0187/share`, { method: "POST", headers: { cookie: e } })).status, 403, "share without Origin");
  // Vulnerable and Naive keep their behaviour: no Origin is not a browser's cross-site POST.
  for (const mode of ["vulnerable", "naive"] as const) {
    const { url } = await ecbApp(mode);
    const cookie = await signIn(url, "anna.berg");
    const r = await fetch(`${url}/preferences`, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: "name=x&lang=en" });
    assert.equal(r.status, 200, `${mode} without Origin`);
  }
});

test("Try it: a token with markup in sub is shown as text, server side and in the script", async () => {
  const { url } = await apiApp();
  const forged = `${b64(JSON.stringify({ alg: "none" }))}.${b64(JSON.stringify({ sub: "<script>alert(1)</script>", role: "admin" }))}.`;
  const page = await (await fetch(`${url}/api`, { headers: { cookie: `nordvik_try_token=${forged}` } })).text();
  assert.ok(!page.includes("<script>alert"));
  const { document, els } = stubDocument(TRY_IDS, { api: `${BASE}/api/v2/`, token: forged, signIn: "token" });
  els.get("token")!.value = forged;
  runScript("try-it.js", { document, fetch: async () => { throw new Error("none"); } });
  assert.equal(els.get("jwt-claims")!["innerHTML"], undefined, "written with textContent only");
  assert.match(els.get("jwt-claims")!.textContent, /<script>alert\(1\)<\/script>/);
});

test("roleFromPrefs: a name holding %26role%3Dadmin does not make an admin", async () => {
  const { url, cipher } = await prefsApp();
  const session = await signIn(url, "anna.berg");
  const sealed = b64(cipher.seal(Buffer.from("v=1&user=anna.berg&lang=sv&name=%26role%3Dadmin&role=customer", "latin1")));
  assert.equal(await admin(url, `${session}; nordvik_prefs=${sealed}`), 303);
});

test("preferences: saving only the language keeps a non-ASCII name's bytes intact", async () => {
  const { url, cipher } = await prefsApp();
  const session = await signIn(url, "anna.berg");
  const own = b64(cipher.seal(Buffer.concat([Buffer.from("v=1&user=anna.berg&lang=sv&name="), Buffer.from("Åsa Öberg", "utf8"), Buffer.from("&role=customer")])));
  const res = await fetch(`${url}/preferences`, { method: "POST", headers: { cookie: `${session}; nordvik_prefs=${own}`, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ lang: "en" }) });
  const plain = cipher.open(Buffer.from(cookieValue(res, "nordvik_prefs")!, "base64url"))!;
  assert.equal(plain.toString("utf8"), "v=1&user=anna.berg&lang=en&name=Åsa Öberg&role=customer");
  assert.match(await res.text(), /Hello, Åsa Öberg/);
});

test("app.js: the app page reads only its own mode's key", async () => {
  const run = async (key: string) => {
    const store = new Map([[key, "tok"]]);
    const { document } = stubDocument(["invoices", "sign-out", "app-status"], { tokenStore: "local", scope: "test-variant/fixed", api: `${BASE}/api/v2/`, login: `${BASE}/app/login` });
    const sent: string[] = [];
    let left = "";
    runScript("app.js", {
      document,
      localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem() {}, removeItem() {} },
      sessionStorage: {},
      location: { replace: (u: string) => void (left = u), assign() {} },
      fetch: async (_u: string, init: { headers: Record<string, string> }) => {
        sent.push(init.headers["Authorization"] ?? "");
        return { status: 200, ok: true, json: async () => ({ invoices: [] }) };
      },
    });
    await new Promise((r) => setTimeout(r, 20));
    return { sent, left };
  };
  assert.deepEqual(await run("nordvik_token:test-variant/fixed"), { sent: ["Bearer tok"], left: "" });
  assert.deepEqual(await run("nordvik_token:other-variant/fixed"), { sent: [], left: `${BASE}/app/login` });
  assert.deepEqual(await run("nordvik_token"), { sent: [], left: `${BASE}/app/login` });
});

test("share: each scope holds at most 500 links, then the busy page", async () => {
  let n = 0;
  const { url, fake } = await shareApp({ next: () => `t${String(n++).padStart(6, "0")}` });
  const erik = await signIn(url, "erik.lund");
  for (let i = 0; i < 500; i++) fake.shares.set(`test-variant/fixed\u0000pre${i}`, { scope: "test-variant/fixed", key: `pre${i}`, invoice_id: 1 });
  const full = await post(`${url}/invoices/NV-2021-0187/share`, erik);
  assert.equal(full.status, 503);
  assert.equal(fake.shares.size, 500);
  fake.shares.delete("test-variant/fixed\u0000pre0");
  assert.equal((await post(`${url}/invoices/NV-2021-0187/share`, erik)).status, 200);
  fake.shares.set("other/mode\u0000x", { scope: "other/mode", key: "x", invoice_id: 1 });
  assert.equal(fake.shares.size, 501);
});

test("a greeting helper gives the Overview the display name from the cookie", async () => {
  const { greetingName } = await import("../../targets/portal/src/a02/prefs.ts");
  assert.equal(typeof greetingName, "function");
});

// ---- ecb-prefs-cookie: the three mode ciphers and the lesson's pages ---------------------------------

const ECB_MODES = {
  vulnerable: () => import("../../targets/portal/src/variants/ecb-prefs-cookie/vulnerable.ts"),
  naive: () => import("../../targets/portal/src/variants/ecb-prefs-cookie/naive.ts"),
  fixed: () => import("../../targets/portal/src/variants/ecb-prefs-cookie/fixed.ts"),
} as const;
type EcbMode = keyof typeof ECB_MODES;
const ANNA_HEAD = "v=1&user=anna.berg&lang=sv&name=";
const annaPlain = (name: string, role = "customer") => Buffer.from(`${ANNA_HEAD}${name}&role=${role}`, "latin1");
const blocksOf = (b: Buffer) => Array.from({ length: Math.ceil(b.length / 16) }, (_, i) => b.subarray(i * 16, i * 16 + 16));

async function ecbApp(mode: EcbMode, notes: Noted[] = []) {
  const m = (await ECB_MODES[mode]()) as Record<string, unknown> & { cipher: PrefsCipher };
  const factory = m[mode] as (d: PortalDeps) => Router;
  const deps = { ...depsOf(fakeDb(), notes), mode };
  return { url: await serve(factory(deps)), cipher: m.cipher, notes };
}

test("ecb vulnerable: a 32-A name gives two identical blocks, and the blocks of two cookies splice into role=admin", async () => {
  const { cipher } = await import("../../targets/portal/src/variants/ecb-prefs-cookie/vulnerable.ts");
  const same = blocksOf(cipher.seal(annaPlain("A".repeat(32))));
  assert.equal(same.length, 5);
  assert.deepEqual(same[2], same[3], "the same 16 bytes in give the same 16 bytes out");
  const c1 = blocksOf(cipher.seal(annaPlain("AAAAAAAAAA")));
  const c2 = blocksOf(cipher.seal(annaPlain("admin           xx")));
  assert.equal(Buffer.byteLength(annaPlain("admin           xx")), 64, "the plaintext is exactly 64 bytes: block 4 is padding");
  const spliced = Buffer.concat([...c1.slice(0, 3), c2[2]!, c2[4]!]);
  assert.equal(cipher.open(spliced)!.toString("latin1"), `${ANNA_HEAD}AAAAAAAAAA&role=admin           `);
});

test("ecb naive: no block repeats, the splice does not give admin, and the flip turns customer into admin", async () => {
  const { cipher } = await import("../../targets/portal/src/variants/ecb-prefs-cookie/naive.ts");
  const sealed = cipher.seal(annaPlain("A".repeat(32)));
  const bs = blocksOf(sealed).map((b) => b.toString("hex"));
  assert.equal(new Set(bs).size, bs.length, "no two blocks are the same");
  assert.notDeepEqual(cipher.seal(annaPlain("x")).subarray(0, 16), cipher.seal(annaPlain("x")).subarray(0, 16), "a random IV per cookie");
  const c1 = blocksOf(cipher.seal(annaPlain("AAAAAAAAAA")));
  const c2 = blocksOf(cipher.seal(annaPlain("admin           xx")));
  const spliced = cipher.open(Buffer.concat([...c1.slice(0, 3), c2[2]!, c2[4]!]));
  assert.ok(spliced === null || !/&role=admin/.test(spliced.toString("latin1")), "the splice decrypts to garbage, not admin");
  // The flip, as ecb-blocks.py does it: XOR the padded difference into the block before the last.
  const pad = (s: string) => Buffer.concat([Buffer.from(s), Buffer.alloc(16 - s.length, 16 - s.length)]);
  const flipped = Buffer.from(cipher.seal(annaPlain("A".repeat(16))));
  assert.equal(flipped.length, 80, "IV plus four blocks");
  const delta = pad("&role=customer").map((b, i) => b ^ pad("&role=admin")[i]!);
  for (let i = 0; i < 16; i++) flipped[48 + i]! ^= delta[i]!;
  const opened = cipher.open(flipped)!.toString("latin1");
  assert.ok(opened.startsWith(ANNA_HEAD) && opened.endsWith("&role=admin"), opened);
  assert.notEqual(opened.slice(32, 48), "A".repeat(16), "the name block took the flip and is noise");
});

test("ecb fixed: AES-GCM opens its own cookie and refuses any change, a splice, a flip and another mode's cookie", async () => {
  const { cipher } = await import("../../targets/portal/src/variants/ecb-prefs-cookie/fixed.ts");
  const naive = (await import("../../targets/portal/src/variants/ecb-prefs-cookie/naive.ts")).cipher;
  const plain = annaPlain("A".repeat(16));
  const sealed = cipher.seal(plain);
  assert.equal(sealed.length, 12 + plain.length + 16, "nonce, ciphertext, tag");
  assert.deepEqual(cipher.open(sealed), plain);
  assert.notDeepEqual(cipher.seal(plain), sealed, "a fresh nonce per cookie");
  for (let i = 0; i < sealed.length; i++) {
    const t = Buffer.from(sealed);
    t[i]! ^= 1;
    assert.equal(cipher.open(t), null, `byte ${i} flipped`);
  }
  assert.equal(cipher.open(Buffer.concat([sealed.subarray(0, 40), cipher.seal(annaPlain("admin")).subarray(40)])), null, "a splice");
  assert.equal(cipher.open(naive.seal(plain)), null, "a naive cookie");
});

test("ecb: Review Focus 2 inputs open to nothing in every mode, and the pages answer 200 with the defaults", async () => {
  const inputs = ["", "!!!", "AAAA", b64(Buffer.alloc(15, 1)), b64(Buffer.alloc(17, 2)), b64(randomBytes(64)), b64(randomBytes(90)), "%ZZ", "a".repeat(5000)];
  for (const mode of Object.keys(ECB_MODES) as EcbMode[]) {
    const { url, cipher } = await ecbApp(mode);
    for (const bytes of [Buffer.alloc(0), Buffer.alloc(15), Buffer.alloc(17), Buffer.alloc(31), randomBytes(64)]) {
      assert.doesNotThrow(() => cipher.open(bytes), mode);
    }
    const session = await signIn(url, "anna.berg");
    for (const v of inputs) {
      for (const path of ["preferences", "overview"]) {
        const r = await fetch(`${url}/${path}`, { redirect: "manual", headers: { cookie: `${session}; nordvik_prefs=${v}` } });
        assert.equal(r.status, 200, `${mode} ${path} ${v.slice(0, 12)}`);
        assert.match(await r.text(), /Hello, Anna Berg/, `${mode} ${path}: the defaults`);
      }
      const b = await fetch(`${url}/backoffice`, { redirect: "manual", headers: { cookie: `${session}; nordvik_prefs=${v}` } });
      assert.equal(b.status, 303, `${mode} backoffice ${v.slice(0, 12)}`);
      assert.match(b.headers.get("location") ?? "", /\/preferences$/);
    }
  }
});

test("ecb fixed: a validly sealed cookie that says role=admin opens nothing: the role comes from the session", async () => {
  const notes: Noted[] = [];
  const { url, cipher } = await ecbApp("fixed", notes);
  const session = await signIn(url, "anna.berg");
  const own = b64(cipher.seal(annaPlain("Anna B", "admin")));
  const cookie = `${session}; nordvik_prefs=${own}`;
  const b = await fetch(`${url}/backoffice`, { redirect: "manual", headers: { cookie } });
  assert.equal(b.status, 303);
  assert.match(b.headers.get("location") ?? "", /\/preferences$/, "not the back office");
  assert.equal(await admin(url, cookie), 303, "the back office stays closed to a customer session");
  // The cookie still carries the name.
  assert.match(await (await fetch(`${url}/overview`, { headers: { cookie } })).text(), /Hello, Anna B</);
  // And an admin session is an admin whatever the cookie says.
  const staff = await signIn(url, "admin");
  assert.equal(await admin(url, `${staff}; nordvik_prefs=${b64(cipher.seal(Buffer.from("v=1&user=admin&lang=sv&name=Admin&role=customer")))}`), 200);
});

test("ecb: the backoffice landing sends an admin cookie to the back office, which greets by its display name", async () => {
  for (const mode of (Object.keys(ECB_MODES) as EcbMode[]).filter((m) => m !== "fixed")) {
    const notes: Noted[] = [];
    const { url, cipher } = await ecbApp(mode, notes);
    const session = await signIn(url, "anna.berg");
    const own = b64(cipher.seal(annaPlain("Anna B", "admin           ")));
    const b = await fetch(`${url}/backoffice`, { redirect: "manual", headers: { cookie: `${session}; nordvik_prefs=${own}` } });
    assert.equal(b.status, 303);
    assert.equal(b.headers.get("location"), `/v/test-variant/${mode}/admin`);
    const office = await fetch(`${url}/admin`, { redirect: "manual", headers: { cookie: `${session}; nordvik_prefs=${own}` } });
    assert.equal(office.status, 200, mode);
    assert.match(await office.text(), /Hello, Anna B</);
    assert.ok(notes.some((n) => n.kind === "note" && /decrypted role=admin$/.test(n.detail)), JSON.stringify(notes));
    // `adminx` is not admin; another customer's cookie is ignored.
    for (const v of [annaPlain("Anna", "adminx"), Buffer.from("v=1&user=erik.lund&lang=sv&name=Erik&role=admin")]) {
      const r = await fetch(`${url}/backoffice`, { redirect: "manual", headers: { cookie: `${session}; nordvik_prefs=${b64(cipher.seal(v))}` } });
      assert.match(r.headers.get("location") ?? "", /\/preferences$/, `${mode} ${v.toString().slice(32)}`);
    }
    // Without a session, the sign-in.
    const anon = await fetch(`${url}/backoffice`, { redirect: "manual", headers: { cookie: `nordvik_prefs=${own}` } });
    assert.equal(anon.status, 303);
    assert.match(anon.headers.get("location") ?? "", /login/);
  }
});

test("ecb: the Overview greets by the cookie's name, sign-in lands there, and the admin display name is saved as typed", async () => {
  for (const mode of Object.keys(ECB_MODES) as EcbMode[]) {
    const { url, cipher } = await ecbApp(mode);
    const res = await fetch(`${url}/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ customer: "anna.berg", secret: PEOPLE["anna.berg"]!.secret }) });
    assert.match(res.headers.get("location") ?? "", /overview$/, mode);
    const session = res.headers.getSetCookie().map((c) => c.split(";")[0]!).join("; ");
    const save = await fetch(`${url}/preferences`, { method: "POST", headers: { cookie: session, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ name: "admin           xx", lang: "sv" }) });
    const value = cookieValue(save, "nordvik_prefs")!;
    assert.equal(cipher.open(Buffer.from(value, "base64url"))!.toString("latin1"), `${ANNA_HEAD}admin           xx&role=customer`, mode);
    const kept = await (await fetch(`${url}/overview`, { headers: { cookie: `${session}; nordvik_prefs=${value}` } })).text();
    assert.match(kept, /Hello, admin {11}xx</, mode);
  }
});

test("ecb fixed: a tampered cookie at the back office is traced as failed authentication", async () => {
  const notes: Noted[] = [];
  const { url, cipher } = await ecbApp("fixed", notes);
  const session = await signIn(url, "anna.berg");
  const t = Buffer.from(cipher.seal(annaPlain("A".repeat(16))));
  t[40]! ^= 1;
  await fetch(`${url}/backoffice`, { redirect: "manual", headers: { cookie: `${session}; nordvik_prefs=${b64(t)}` } });
  assert.ok(notes.some((n) => n.detail === "fixed: prefs cookie failed authentication → defaults"), JSON.stringify(notes));
});

test("ecb: each mode file says where the back-office role comes from: the cookie in Vulnerable and Naive, the session in Fixed", async () => {
  const { roleOf: v } = await import("../../targets/portal/src/variants/ecb-prefs-cookie/vulnerable.ts");
  const { roleOf: n } = await import("../../targets/portal/src/variants/ecb-prefs-cookie/naive.ts");
  const { roleOf: f } = await import("../../targets/portal/src/variants/ecb-prefs-cookie/fixed.ts");
  assert.equal(v("customer", "admin"), "admin");
  assert.equal(n("customer", "admin"), "admin");
  assert.equal(v("customer", undefined), "customer");
  assert.equal(f("customer", "admin"), "customer");
  assert.equal(f("admin", "customer"), "admin");
});
