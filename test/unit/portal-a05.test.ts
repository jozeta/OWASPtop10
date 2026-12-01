import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import express from "express";
import type { AddressInfo } from "node:net";
import type pg from "pg";
import type { ErrorPolicy, ErrorReport, Reports } from "../../targets/portal/src/variants/verbose-errors/search.ts";
import { DEBUG_SETTINGS, SEARCH_SQL, debugSettings, detailedJson, detailedPage, genericJson, genericPage, searchRouter } from "../../targets/portal/src/variants/verbose-errors/search.ts";
import { ACCOUNT_SQL, TRUSTED } from "../../targets/portal/src/variants/cors-reflect-origin/account-api.ts";
import { ACCEPT_SQL, COUNTS_SQL, PENDING_SQL } from "../../targets/portal/src/variants/clickjacking/requests.ts";
import { VARIANTS } from "../../targets/portal/src/variants/index.ts";
import type { PortalDeps } from "../../targets/portal/src/variants/index.ts";
import type { Tracer } from "../../packages/trace/src/client.ts";

type Ev = Parameters<Tracer>[0];

// The A05 portal plumbing (verbose-errors' search, API and error renderers) against a stand-in database.

process.env["NODE_ENV"] = "test";
const EVIL = `<script>alert("x")</script>&'`;

const report = (over: Partial<ErrorReport> = {}): ErrorReport => ({
  type: "DatabaseError",
  message: `invalid input syntax for type date: "${EVIL}"`,
  query: { sql: `${SEARCH_SQL} ${EVIL}`, params: [3, EVIL] },
  stack: `error: ${EVIL}\n    at Parser.parseErrorMessage (/app/node_modules/pg-protocol/dist/parser.js:285:98)`,
  request: { method: "GET", path: `/invoices/search${EVIL}`, query: { from: EVIL, [EVIL]: "1" } },
  settings: { NODE_ENV: "development", REPORTS_DATABASE_URL: `postgresql://x:${EVIL}@postgres:5432/nordvik` },
  ...over,
});

test("DEBUG_SETTINGS is the brief's list, and NODE_ENV is reported as development whatever the process has", () => {
  assert.deepEqual(DEBUG_SETTINGS, ["NODE_ENV", "REPORTS_DATABASE_URL", "FETCHER_URL", "MAIL_URL"]);
  const env = { NODE_ENV: "production", REPORTS_DATABASE_URL: "postgresql://r:p@postgres:5432/nordvik", FETCHER_URL: "http://f", MAIL_URL: "http://m", DB_PASSWORD: "never-shown" };
  assert.deepEqual(debugSettings(env), { NODE_ENV: "development", REPORTS_DATABASE_URL: "postgresql://r:p@postgres:5432/nordvik", FETCHER_URL: "http://f", MAIL_URL: "http://m" });
  assert.deepEqual(debugSettings({}), { NODE_ENV: "development", REPORTS_DATABASE_URL: "", FETCHER_URL: "", MAIL_URL: "" });
});

test("the detailed page escapes everything it prints", () => {
  const out = detailedPage(report());
  assert.ok(!out.includes("<script>alert"), "no live script");
  assert.ok(!out.includes(EVIL), "the raw value appears nowhere");
  assert.ok(out.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;"), "escaped");
  assert.match(out, /<h1>DatabaseError at \/invoices\/search&lt;script&gt;/);
  for (const h of ["Message", "Query", "Stack", "Request", "Settings"]) assert.match(out, new RegExp(`<h2>${h}</h2>`));
  assert.match(out, /<script src="\/static\/frame\.js" defer><\/script>/);
});

test("the detailed page caps a long stack at 4 KB", () => {
  const out = detailedPage(report({ stack: `error\n${"    at x (/app/y.js:1:1)\n".repeat(1000)}` }));
  const pre = /<pre class="debug-stack">([\s\S]*?)<\/pre>/.exec(out)?.[1] ?? "";
  assert.ok(pre.length <= 4096 + 40, `stack shown: ${pre.length} chars`);
  assert.match(pre, /…$/);
});

test("the detailed JSON has the five fields; the generic renderers carry only the reference", () => {
  assert.deepEqual(Object.keys(detailedJson(report())), ["error", "query", "stack", "request", "settings"]);
  assert.equal(detailedJson(report()).error, `DatabaseError: invalid input syntax for type date: "${EVIL}"`);
  assert.deepEqual(genericJson("1a2b3c4d"), { error: "Something went wrong", reference: "1a2b3c4d" });
  const page = genericPage({ base: "/v/verbose-errors/fixed", user: { username: "anna.berg", role: "customer" } }, "1a2b3c4d");
  assert.match(page, /<h1>Something went wrong<\/h1>/);
  assert.match(page, /Reference: <code>1a2b3c4d<\/code>/);
});

// ---- the router against stand-in databases ---------------------------------------------------------

/** The portal's own database: the sign-in check only (Anna, any password). */
const portalDb = {
  query: async (sql: string) => {
    if (sql.includes("crypt($2, COALESCE(c.password_hash, $3))")) return { rows: [{ id: 3, username: "anna.berg", role: "customer", email: "anna.berg@nordvik.example" }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  },
} as unknown as pg.Pool;

/** The reporting database: a date Postgres can't read throws as node-postgres does. */
const reports: Reports = {
  query: async (_sql: string, params: unknown[]) => {
    const from = String(params[1]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) {
      const err = new Error(`invalid input syntax for type date: "${from}"`);
      Object.defineProperty(err, "constructor", { value: class DatabaseError {} });
      throw err;
    }
    return { rows: [{ number: "NV-2021-0159", description: "Reindeer hide seat pad", amount_sek: 595, status: "paid", issued: new Date(2021, 9, 28) }] };
  },
};

async function serve(policy: ErrorPolicy, events: Ev[]) {
  const deps: PortalDeps = { db: portalDb, trace: (e) => void events.push(e), variant: "verbose-errors", mode: "fixed" };
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use("/v/verbose-errors/fixed", searchRouter(deps, policy, { reports }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v/verbose-errors/fixed`;
  const res = await fetch(`${url}/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "customer=anna.berg&secret=x" });
  const cookie = res.headers.getSetCookie()[0]!.split(";")[0]!;
  return { url, cookie, close: () => server.close() };
}

test("searchRouter: each policy answers the page and the API as it says", async () => {
  const errors: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void errors.push(args.join(" "));
  try {
    for (const [page, api] of [["detailed", "detailed"], ["generic", "detailed"], ["generic", "generic"]] as const) {
      const events: Ev[] = [];
      const s = await serve({ page, api }, events);
      try {
        const p = await fetch(`${s.url}/invoices/search?from=last-week`, { headers: { cookie: s.cookie } });
        const text = await p.text();
        assert.equal(p.status, 500);
        assert.equal(text.includes("REPORTS_DATABASE_URL"), page === "detailed", `${page} page`);
        assert.equal(/Reference: <code>[0-9a-f]{8}<\/code>/.test(text), page === "generic", `${page} page`);
        const a = await fetch(`${s.url}/api/invoices/search?from=last-week`, { headers: { cookie: s.cookie } });
        const body = (await a.json()) as Record<string, unknown>;
        assert.equal(a.status, 500);
        assert.match(a.headers.get("content-type") ?? "", /^application\/json/);
        assert.deepEqual(Object.keys(body), api === "detailed" ? ["error", "query", "stack", "request", "settings"] : ["error", "reference"], `${api} API`);
        const notes = events.filter((e) => e.kind === "note").map((e) => e.detail);
        assert.equal(notes.length, 2);
        for (const [i, kind] of [page, api].entries()) assert.match(notes[i]!, kind === "detailed" ? /^error page: detailed, settings shown$/ : /^error: reference [0-9a-f]{8}, details in the server log$/);
        assert.equal(events.filter((e) => e.kind === "sql" && e.detail.startsWith(SEARCH_SQL)).length, 2);
        const ok = await fetch(`${s.url}/invoices/search?from=2021-10-01`, { headers: { cookie: s.cookie } });
        assert.equal(ok.status, 200);
        assert.match(await ok.text(), /NV-2021-0159[\s\S]*href="\/v\/verbose-errors\/fixed\/api\/invoices\/search\?from=2021-10-01">Download as JSON<\/a>/);
      } finally {
        s.close();
      }
    }
  } finally {
    console.error = original;
  }
  // Every generic answer logged its details under its reference.
  assert.equal(errors.length, 3);
  for (const line of errors) assert.match(line, /^error [0-9a-f]{8}: GET \/v\/verbose-errors\/fixed\/(api\/)?invoices\/search\?from=last-week: [\s\S]*invalid input syntax/);
});

test("verbose-errors is registered in all three modes", () => {
  assert.deepEqual(Object.keys(VARIANTS["verbose-errors"] ?? {}).sort(), ["fixed", "naive", "vulnerable"]);
});

// ---- cors-reflect-origin: the account API and its CORS policy ---------------------------------------------------

const ATTACKER = "http://127.0.0.1:8091";
const PARTNER = "https://partners.nordvik.example";
const ERIK_ACCOUNT = { customer: "erik.lund", name: "Erik Lund", email: "erik.lund@nordvik.example", city: "Uppsala", refundAccount: "SE00 1111 2222 3333 4444 5555", openInvoices: 1 };

/** The portal's database for the account API: the sign-in check (Erik, any password) and the account query. */
const accountDb = {
  query: async (sql: string, params: unknown[]) => {
    if (sql.includes("crypt($2, COALESCE(c.password_hash, $3))")) return { rows: [{ id: 2, username: "erik.lund", role: "customer", email: "erik.lund@nordvik.example" }], rowCount: 1 };
    if (sql === ACCOUNT_SQL) {
      assert.deepEqual(params, [2]);
      return { rows: [{ username: "erik.lund", full_name: "Erik Lund", email: "erik.lund@nordvik.example", city: "Uppsala", refund_iban: "SE00 1111 2222 3333 4444 5555", open_invoices: "1" }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  },
} as unknown as pg.Pool;

async function serveCors(mode: "vulnerable" | "naive" | "fixed", events: Ev[]) {
  const factory = VARIANTS["cors-reflect-origin"]?.[mode];
  assert.ok(factory, `cors-reflect-origin/${mode} is registered`);
  const deps: PortalDeps = { db: accountDb, trace: (e) => void events.push(e), variant: "cors-reflect-origin", mode };
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use(`/v/cors-reflect-origin/${mode}`, factory(deps));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v/cors-reflect-origin/${mode}`;
  const res = await fetch(`${url}/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "customer=erik.lund&secret=x" });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "overview", "a customer lands on the Overview");
  const cookie = res.headers.getSetCookie()[0]!.split(";")[0]!;
  return { url, cookie, close: () => server.close() };
}

const preflight = (url: string, origin: string, path = "api/account") =>
  fetch(`${url}/${path}`, { method: "OPTIONS", headers: { origin, "access-control-request-method": "GET", "access-control-request-headers": "x-requested-with" } });
const corsGet = (url: string, cookie: string, origin?: string, path = "api/account") => fetch(`${url}/${path}`, { headers: { cookie, ...(origin ? { origin } : {}) } });
const corsOf = (r: Response) => ({ origin: r.headers.get("access-control-allow-origin"), credentials: r.headers.get("access-control-allow-credentials") });

test("cors-reflect-origin: the Overview's widget fetches the address in data-api, never one relative to the page", () => {
  const widget = readFileSync(new URL("../../targets/portal/src/public/a05/account-widget.js", import.meta.url), "utf8");
  assert.match(widget, /fetch\(api, \{/);
  assert.match(widget, /const api = list\.dataset\.api;/);
  assert.doesNotMatch(widget, /fetch\(["'`]/, "no literal, page-relative address");
});

test("cors-reflect-origin: TRUSTED is the partner's origin only, and the mode lines are the brief's", async () => {
  assert.deepEqual(TRUSTED, [PARTNER]);
  const { readFile } = await import("node:fs/promises");
  const src = (m: string) => readFile(new URL(`../../targets/portal/src/variants/cors-reflect-origin/${m}.ts`, import.meta.url), "utf8");
  const vul = await src("vulnerable");
  assert.ok(vul.startsWith("// VULNERABLE ON PURPOSE: A05 cors-reflect-origin\n"));
  assert.match(vul, /^ {4}preflight: \(origin\) => origin, \/\/ nosemgrep/m);
  assert.match(vul, /^ {4}response: \(origin\) => origin, \/\/ nosemgrep/m);
  const naive = await src("naive");
  assert.ok(naive.startsWith("// VULNERABLE ON PURPOSE: A05 cors-reflect-origin\n"));
  assert.match(naive, /^ {4}preflight: \(origin\) => \(origin && TRUSTED\.includes\(origin\) \? origin : undefined\),$/m);
  assert.match(naive, /^ {4}response: \(origin\) => origin, \/\/ nosemgrep/m);
  const fixed = await src("fixed");
  assert.doesNotMatch(fixed, /nosemgrep|VULNERABLE ON PURPOSE/);
  assert.match(fixed, /^ {4}preflight: allowlisted,$/m);
  assert.match(fixed, /^ {4}response: allowlisted,$/m);
});

test("cors-reflect-origin: every mode serves Erik's account to his own Overview, and 401 signed out, with Vary: Origin", async () => {
  for (const mode of ["vulnerable", "naive", "fixed"] as const) {
    const s = await serveCors(mode, []);
    try {
      const own = await corsGet(s.url, s.cookie);
      assert.equal(own.status, 200, mode);
      assert.deepEqual(await own.json(), ERIK_ACCOUNT, mode);
      assert.equal(own.headers.get("vary"), "Origin", mode);
      assert.equal(own.headers.get("cache-control"), "no-store", mode);
      assert.deepEqual(corsOf(own), { origin: null, credentials: null }, `${mode}: no Origin, no CORS headers`);
      const out = await fetch(`${s.url}/api/account`, { headers: { origin: PARTNER } });
      assert.equal(out.status, 401, mode);
      assert.deepEqual(await out.json(), { error: "Sign in first." }, mode);
      assert.equal(out.headers.get("vary"), "Origin", mode);
      const overview = await fetch(`${s.url}/overview`, { headers: { cookie: s.cookie } });
      const html = await overview.text();
      assert.equal(overview.status, 200, mode);
      assert.match(html, /<h1>Welcome back, erik\.lund<\/h1>/);
      // The widget's API address is absolute, so overview/ (a trailing slash) reads the same API.
      for (const path of ["overview", "overview/"]) {
        const page = await (await fetch(`${s.url}/${path}`, { headers: { cookie: s.cookie } })).text();
        assert.ok(page.includes(`<dl class="facts account-facts" data-account data-api="/v/cors-reflect-origin/${mode}/api/account">`), `${mode} ${path}`);
      }
      assert.match(html, /<script src="\/static\/a05\/account-widget\.js" defer><\/script>/);
      const gone = await fetch(`${s.url}/overview`, { redirect: "manual" });
      assert.equal(gone.status, 303, mode);
    } finally {
      s.close();
    }
  }
});

test("cors-reflect-origin vulnerable: OPTIONS and GET echo http://127.0.0.1:8091 with credentials", async () => {
  const events: Ev[] = [];
  const s = await serveCors("vulnerable", events);
  try {
    const pre = await preflight(s.url, ATTACKER);
    assert.equal(pre.status, 204);
    assert.deepEqual(corsOf(pre), { origin: ATTACKER, credentials: "true" });
    assert.equal(pre.headers.get("access-control-allow-methods"), "GET");
    assert.equal(pre.headers.get("access-control-allow-headers"), "X-Requested-With");
    assert.equal(pre.headers.get("access-control-max-age"), "0");
    assert.equal(pre.headers.get("vary"), "Origin");
    const get = await corsGet(s.url, s.cookie, ATTACKER);
    assert.deepEqual(corsOf(get), { origin: ATTACKER, credentials: "true" });
    assert.deepEqual(await get.json(), ERIK_ACCOUNT);
    // Anything at all is echoed, `null` included.
    assert.equal(corsOf(await corsGet(s.url, s.cookie, "null")).origin, "null");
    const notes = events.filter((e) => e.kind === "note").map((e) => e.detail);
    assert.deepEqual(notes.slice(0, 2), [`cors: preflight from ${ATTACKER} → allowed`, `cors: GET api/account from ${ATTACKER} → allowed with credentials`]);
  } finally {
    s.close();
  }
});

test("cors-reflect-origin naive: OPTIONS from 8091 has no ACAO, GET echoes it", async () => {
  const events: Ev[] = [];
  const s = await serveCors("naive", events);
  try {
    const pre = await preflight(s.url, ATTACKER);
    assert.equal(pre.status, 204);
    assert.deepEqual(corsOf(pre), { origin: null, credentials: null });
    assert.equal(pre.headers.get("access-control-allow-headers"), null);
    assert.equal(pre.headers.get("vary"), "Origin");
    const get = await corsGet(s.url, s.cookie, ATTACKER);
    assert.deepEqual(corsOf(get), { origin: ATTACKER, credentials: "true" });
    assert.deepEqual(corsOf(await preflight(s.url, PARTNER)), { origin: PARTNER, credentials: "true" });
    const notes = events.filter((e) => e.kind === "note").map((e) => e.detail);
    assert.deepEqual(notes, [`cors: preflight from ${ATTACKER} → refused (not on the list)`, `cors: GET api/account from ${ATTACKER} → allowed with credentials`, `cors: preflight from ${PARTNER} → allowed`]);
  } finally {
    s.close();
  }
});

test("cors-reflect-origin fixed: neither echoes 8091; the partner origin gets ACAO and Vary: Origin on OPTIONS and GET; look-alikes are refused", async () => {
  const events: Ev[] = [];
  const s = await serveCors("fixed", events);
  try {
    for (const origin of [ATTACKER, "null", "http://127.0.0.1:8082.evil.example", `${PARTNER}/`, PARTNER.toUpperCase(), "http://partners.nordvik.example", `${PARTNER}.evil.example`, "http://127.0.0.1:8082"]) {
      const pre = await preflight(s.url, origin);
      assert.deepEqual(corsOf(pre), { origin: null, credentials: null }, `OPTIONS ${origin}`);
      assert.equal(pre.headers.get("vary"), "Origin");
      const get = await corsGet(s.url, s.cookie, origin);
      assert.deepEqual(corsOf(get), { origin: null, credentials: null }, `GET ${origin}`);
      assert.equal(get.headers.get("vary"), "Origin");
      for (const path of ["api/nothing", "api/account/x"]) {
        assert.deepEqual(corsOf(await corsGet(s.url, s.cookie, origin, path)), { origin: null, credentials: null }, `GET ${path} ${origin}`);
        assert.deepEqual(corsOf(await preflight(s.url, origin, path)), { origin: null, credentials: null }, `OPTIONS ${path} ${origin}`);
      }
    }
    const pre = await preflight(s.url, PARTNER);
    assert.deepEqual(corsOf(pre), { origin: PARTNER, credentials: "true" });
    assert.equal(pre.headers.get("vary"), "Origin");
    const get = await corsGet(s.url, s.cookie, PARTNER);
    assert.deepEqual(corsOf(get), { origin: PARTNER, credentials: "true" });
    assert.equal(get.headers.get("vary"), "Origin");
    assert.deepEqual(await get.json(), ERIK_ACCOUNT);
    const notes = events.filter((e) => e.kind === "note").map((e) => e.detail);
    assert.equal(notes[0], `cors: preflight from ${ATTACKER} → refused (not on the list)`);
    assert.equal(notes[1], `cors: GET api/account from ${ATTACKER} → refused (not on the list)`);
    assert.ok(notes.includes(`cors: GET api/account from ${PARTNER} → allowed with credentials`));
  } finally {
    s.close();
  }
});

test("cors-reflect-origin: a long Origin is cut in the trace", async () => {
  const events: Ev[] = [];
  const s = await serveCors("vulnerable", events);
  try {
    await corsGet(s.url, s.cookie, `http://${"a".repeat(500)}.example`);
    const note = events.find((e) => e.kind === "note")!.detail;
    assert.ok(note.length < 220, note);
    assert.match(note, /…/);
  } finally {
    s.close();
  }
});

test("the account widget asks its own API with X-Requested-With and writes text only", async () => {
  const { readFile } = await import("node:fs/promises");
  const js = await readFile(new URL("../../targets/portal/src/public/a05/account-widget.js", import.meta.url), "utf8");
  assert.match(js, /fetch\(api, \{ credentials: "same-origin", headers: \{ "X-Requested-With": "XMLHttpRequest" \} \}\)/);
  assert.match(js, /textContent/);
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
});

test("cors-reflect-origin is registered in all three modes", () => {
  assert.deepEqual(Object.keys(VARIANTS["cors-reflect-origin"] ?? {}).sort(), ["fixed", "naive", "vulnerable"]);
});

// ---- clickjacking: the sharing request pages and their framing header -------------------------------------------

const PRESENTER = process.env["PRESENTER_ORIGIN"] ?? "http://127.0.0.1:8080";
const FRAMED = `frame-ancestors ${PRESENTER}`;

/** The portal's database for the sharing request: Erik's sign-in, his pending request from Anna, and the accept. */
function requestsDb(state: { status: string; accepted: number }) {
  return {
    query: async (sql: string, params: unknown[]) => {
      if (sql.includes("crypt($2, COALESCE(c.password_hash, $3))")) return { rows: [{ id: 2, username: "erik.lund", role: "customer", email: "erik.lund@nordvik.example" }], rowCount: 1 };
      if (sql === PENDING_SQL) return state.status === "pending" ? { rows: [{ id: 1, full_name: "Anna Berg" }], rowCount: 1 } : { rows: [], rowCount: 0 };
      if (sql === ACCEPT_SQL) {
        // node-postgres rejects an id Postgres can't hold as an integer.
        if (String(params[0]).length > 9) throw new Error('value "9999999999" is out of range for type integer');
        if (state.status !== "pending") return { rows: [], rowCount: 0 };
        state.status = "accepted";
        state.accepted++;
        return { rows: [{ username: "anna.berg" }], rowCount: 1 };
      }
      if (sql === COUNTS_SQL) return { rows: [{ n: "3", open: "1" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
  } as unknown as pg.Pool;
}

async function serveRequests(mode: "vulnerable" | "naive" | "fixed", events: Ev[], state = { status: "pending", accepted: 0 }) {
  const factory = VARIANTS["clickjacking"]?.[mode];
  assert.ok(factory, `clickjacking/${mode} is registered`);
  const deps: PortalDeps = { db: requestsDb(state), trace: (e) => void events.push(e), variant: "clickjacking", mode };
  const app = express();
  // As server.ts: the portal-wide header first, the 404 after every router.
  app.use((_req, res, next) => {
    res.setHeader("Content-Security-Policy", FRAMED);
    next();
  });
  app.use(express.urlencoded({ extended: false }));
  app.use(`/v/clickjacking/${mode}`, factory(deps));
  app.use((_req, res) => void res.status(404).send("not found"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v/clickjacking/${mode}`;
  const res = await fetch(`${url}/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "customer=erik.lund&secret=x" });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "overview", "a customer lands on the Overview");
  assert.equal(res.headers.get("content-security-policy"), mode === "fixed" ? FRAMED : null, `${mode}: the sign-in's redirect`);
  const cookie = res.headers.getSetCookie()[0]!.split(";")[0]!;
  return { url, cookie, state, close: () => server.close() };
}

const cspOf = (r: Response) => r.headers.get("content-security-policy");
const postForm = (url: string, cookie: string, body: string) => fetch(url, { method: "POST", redirect: "manual", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body });

test("clickjacking: the mode lines are the brief's", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = (m: string) => readFile(new URL(`../../targets/portal/src/variants/clickjacking/${m}.ts`, import.meta.url), "utf8");
  const vul = await src("vulnerable");
  assert.ok(vul.startsWith("// VULNERABLE ON PURPOSE: A05 clickjacking\n"));
  assert.match(vul, /^const frameAncestors: FrameAncestors = \(\) => undefined; \/\/ nosemgrep/m);
  const naive = await src("naive");
  assert.ok(naive.startsWith("// VULNERABLE ON PURPOSE: A05 clickjacking\n"));
  assert.match(naive, /^const frameAncestors: FrameAncestors = \(path, own\) => \(path\.startsWith\("\/account\/"\) \? own : undefined\); \/\/ nosemgrep/m);
  const fixed = await src("fixed");
  assert.doesNotMatch(fixed, /nosemgrep|VULNERABLE ON PURPOSE/);
  assert.match(fixed, /^const frameAncestors: FrameAncestors = \(_path, own\) => own;$/m);
});

test("clickjacking: each mode's frame-ancestors on the pages, a 404 and an error", async () => {
  const want = {
    vulnerable: { overview: null, requests: null, sharing: null, shared: null, missing: null, accountMissing: null, error: null },
    naive: { overview: null, requests: FRAMED, sharing: FRAMED, shared: null, missing: null, accountMissing: FRAMED, error: FRAMED },
    fixed: { overview: FRAMED, requests: FRAMED, sharing: FRAMED, shared: FRAMED, missing: FRAMED, accountMissing: FRAMED, error: FRAMED },
  } as const;
  const errors: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void errors.push(args.join(" "));
  try {
    for (const mode of ["vulnerable", "naive", "fixed"] as const) {
      const s = await serveRequests(mode, []);
      try {
        const w = want[mode];
        const at = (path: string) => fetch(`${s.url}/${path}`, { redirect: "manual", headers: { cookie: s.cookie } });
        for (const [key, path] of [["overview", "overview"], ["requests", "account/sharing/requests"], ["sharing", "account/sharing"], ["shared", "shared"], ["missing", "nothing"], ["accountMissing", "account/nothing"]] as const) {
          assert.equal(cspOf(await at(path)), w[key], `${mode} ${path}`);
        }
        const page = await (await at("account/sharing/requests")).text();
        const csrf = /<form id="request-accept"[^>]*>\s*<input type="hidden" name="csrf" value="([0-9a-f]{64})">/.exec(page)?.[1];
        assert.ok(csrf, page);
        // An id past Postgres's integer never reaches the database: it is the portal's 404.
        for (const id of ["9999999999", "2147483648", "1".repeat(40)]) {
          const tooBig = await postForm(`${s.url}/account/sharing/requests/${id}/accept`, s.cookie, `csrf=${csrf}`);
          assert.equal(tooBig.status, 404, `${mode} ${id}`);
          assert.equal(cspOf(tooBig), w.accountMissing, `${mode} ${id}`);
        }
        assert.equal(s.state.status, "pending", `${mode}: nothing accepted`);
        // A path Express can't decode reaches the mode's error handler.
        const broken = await postForm(`${s.url}/account/sharing/requests/%E0%A4/accept`, s.cookie, `csrf=${csrf}`);
        assert.equal(broken.status, 500, mode);
        assert.equal(cspOf(broken), w.error, `${mode} 500`);
        assert.doesNotMatch(await broken.text(), /URI|decode|csrf/, "the error page names no detail and carries no token");
      } finally {
        s.close();
      }
    }
  } finally {
    console.error = original;
  }
});

test("clickjacking: the requests page and the Overview carry the Accept forms at the top of the main column", async () => {
  const s = await serveRequests("vulnerable", []);
  try {
    const requests = await (await fetch(`${s.url}/account/sharing/requests`, { headers: { cookie: s.cookie } })).text();
    assert.match(requests, /<main>\s*<section class="share-request" aria-label="Sharing request">\s*<h1 class="share-request-text">Anna Berg asks to see your invoices\.<\/h1>/);
    assert.match(requests, /<form id="request-accept" method="post" action="\/v\/clickjacking\/vulnerable\/account\/sharing\/requests\/1\/accept" autocomplete="off">\s*<input type="hidden" name="csrf" value="[0-9a-f]{64}">\s*<button type="submit">Accept<\/button>/);
    const overview = await (await fetch(`${s.url}/overview`, { headers: { cookie: s.cookie } })).text();
    assert.match(overview, /<main>\s*<section class="share-request" aria-label="Sharing request">\s*<p class="share-request-text">Anna Berg asks to see your invoices\.<\/p>/);
    assert.match(overview, /<form id="overview-accept" method="post" action="\/v\/clickjacking\/vulnerable\/overview\/requests\/1\/accept" autocomplete="off">\s*<input type="hidden" name="csrf" value="[0-9a-f]{64}">\s*<button type="submit">Accept<\/button>/);
    assert.match(overview, /<h1>Welcome back, erik\.lund<\/h1>/);
  } finally {
    s.close();
  }
});

test("clickjacking: the accept needs the session's token, then traces who accepted", async () => {
  const events: Ev[] = [];
  const s = await serveRequests("fixed", events);
  try {
    for (const body of ["", "csrf=", `csrf=${"0".repeat(64)}`]) {
      const r = await postForm(`${s.url}/account/sharing/requests/1/accept`, s.cookie, body);
      assert.equal(r.status, 403, body);
      assert.equal(cspOf(r), FRAMED);
    }
    assert.equal(s.state.accepted, 0);
    const page = await (await fetch(`${s.url}/overview`, { headers: { cookie: s.cookie } })).text();
    const csrf = /name="csrf" value="([0-9a-f]{64})"/.exec(page)![1]!;
    const ok = await postForm(`${s.url}/overview/requests/1/accept`, s.cookie, `csrf=${csrf}`);
    assert.equal(ok.status, 303);
    assert.equal(ok.headers.get("location"), "/v/clickjacking/fixed/overview");
    assert.equal(s.state.accepted, 1);
    assert.ok(events.some((e) => e.kind === "session" && e.detail === "sharing: erik.lund accepted anna.berg"));
    await fetch(`${s.url}/account/sharing/requests`, { headers: { cookie: s.cookie } });
    assert.ok(events.some((e) => e.kind === "note" && e.detail === "framing: frame-ancestors on /account/sharing/requests"));
  } finally {
    s.close();
  }
});

test("clickjacking is registered in all three modes", () => {
  assert.deepEqual(Object.keys(VARIANTS["clickjacking"] ?? {}).sort(), ["fixed", "naive", "vulnerable"]);
});
