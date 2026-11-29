import { after, test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import type pg from "pg";
import { transportGuard, transportPortal, WIFI_HOST } from "../../targets/portal/src/variants/cleartext-login/transport.ts";
import type { TransportPolicy } from "../../targets/portal/src/variants/cleartext-login/transport.ts";
import { policy as vulnerablePolicy } from "../../targets/portal/src/variants/cleartext-login/vulnerable.ts";
import { policy as naivePolicy } from "../../targets/portal/src/variants/cleartext-login/naive.ts";
import { policy as fixedPolicy } from "../../targets/portal/src/variants/cleartext-login/fixed.ts";
import { A02_BEFORE_BODY } from "../../targets/portal/src/a02/index.ts";
import type { PortalDeps } from "../../targets/portal/src/variants/index.ts";

// cleartext-login's transport plumbing against a stand-in database. The "Wi-Fi" is whatever port the
// test server listens on (transportPortal takes the ports that count as the hotel's :80 and :443), so
// no privileged port is needed.

process.env["NODE_ENV"] = "test";
const BASE = "/v/cleartext-login/fixed";

test("each mode passes the brief's policy to the shared transport", () => {
  assert.deepEqual(vulnerablePolicy, { formAction: "http", redirectToHttps: false, hsts: false, cookie: { secure: false } });
  assert.deepEqual(naivePolicy, { formAction: "https", redirectToHttps: false, hsts: false, cookie: { secure: false } });
  assert.deepEqual(fixedPolicy, { formAction: "https", redirectToHttps: true, hsts: "max-age=31536000; includeSubDomains", cookie: { secure: true } });
});

test("only the Fixed mount has a guard that runs before the body is read", () => {
  assert.deepEqual(
    A02_BEFORE_BODY.map((g) => g.path),
    ["/v/cleartext-login/fixed"],
  );
});

const reply = (rows: unknown[]) => ({ rows, rowCount: rows.length });
const ERIK = { id: 2, username: "erik.lund", role: "customer", email: "erik.lund@nordvik.example", full_name: "Erik Lund" };
const db = {
  query: async (sql: string, params: unknown[] = []) => {
    if (sql.includes("crypt($2, COALESCE(c.password_hash, $3))")) return reply(params[0] === "erik.lund" && params[1] === "lingonberry-2021" ? [ERIK] : []); // secret-scan:allow
    if (sql.includes("SELECT full_name FROM customers WHERE id = $1")) return reply(params[0] === 2 ? [{ full_name: ERIK.full_name }] : []);
    if (sql.includes("FROM invoices WHERE customer_id = $1")) return reply([{ id: 3, number: "NV-2021-0187", description: "Lingonberry jam", amount_sek: 414, status: "open", issued: new Date(2021, 10, 20) }]);
    if (sql.includes("count(*)")) return reply([{ n: "1" }]);
    return reply([]);
  },
} as unknown as pg.Pool;
const deps = (mode: "vulnerable" | "naive" | "fixed"): PortalDeps => ({ db, trace: () => {}, variant: "cleartext-login", mode });

const servers: Array<{ close(): void; closeAllConnections?(): void }> = [];
after(() => {
  for (const s of servers) {
    s.closeAllConnections?.();
    s.close();
  }
});

/** The portal for `policy` on a free port that stands for the hotel's :80 and :443; `early` mounts the guard before the body parser, as server.ts does. */
async function serve(mode: "vulnerable" | "naive" | "fixed", policy: TransportPolicy, early = false): Promise<{ url: string; origin: string; port: number }> {
  const app = express();
  const holder: { port: number } = { port: 0 };
  if (early) app.use(`/v/cleartext-login/${mode}`, transportGuard(policy, () => [holder.port]));
  app.use(express.urlencoded({ extended: false, limit: "16kb" }));
  app.use(`/v/cleartext-login/${mode}`, transportPortal(deps(mode), policy, () => [holder.port]));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  servers.push(server);
  holder.port = (server.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${holder.port}`;
  return { url: `${origin}/v/cleartext-login/${mode}`, origin, port: holder.port };
}
/** The same app seen as the gateway's port: no listener counts as the Wi-Fi. */
async function serveGateway(mode: "vulnerable" | "naive" | "fixed", policy: TransportPolicy): Promise<string> {
  const app = express();
  app.use(express.urlencoded({ extended: false, limit: "16kb" }));
  app.use(`/v/cleartext-login/${mode}`, transportPortal(deps(mode), policy, () => []));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v/cleartext-login/${mode}`;
}

const form = (body: Record<string, string>) => ({ method: "POST", redirect: "manual" as const, headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
const ERIK_FORM = { customer: "erik.lund", secret: "lingonberry-2021" }; // secret-scan:allow

test("vulnerable: the sign-in form posts to its own address, plain HTTP, and the cookie has no Secure", async () => {
  const { url } = await serve("vulnerable", vulnerablePolicy);
  const login = await (await fetch(`${url}/login`)).text();
  assert.match(login, /<form method="post" action="login"/);
  const res = await fetch(`${url}/login`, form(ERIK_FORM));
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "overview");
  const cookie = res.headers.getSetCookie()[0]!;
  assert.match(cookie, /^nordvik_portal_session=[0-9a-f]{64}; Path=\/v\/cleartext-login\/vulnerable\/; HttpOnly; SameSite=Lax$/);
  assert.equal(res.headers.get("strict-transport-security"), null);
});

test("naive on the Wi-Fi: the form posts to the HTTPS origin, the 303 goes back to http, the cookie has no Secure", async () => {
  const { url } = await serve("naive", naivePolicy);
  const login = await (await fetch(`${url}/login`)).text();
  assert.ok(login.includes(`action="https://${WIFI_HOST}/v/cleartext-login/naive/login"`), login.match(/<form[^>]*>/)?.[0]);
  const res = await fetch(`${url}/login`, form(ERIK_FORM));
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), `http://${WIFI_HOST}/v/cleartext-login/naive/overview`);
  assert.doesNotMatch(res.headers.getSetCookie()[0]!, /Secure/i);
});

test("naive through the gateway (the Victim pane): the form and the redirect stay on the page's own address", async () => {
  const url = await serveGateway("naive", naivePolicy);
  assert.match(await (await fetch(`${url}/login`)).text(), /<form method="post" action="login"/);
  const res = await fetch(`${url}/login`, form(ERIK_FORM));
  assert.equal(res.headers.get("location"), "overview");
});

test("the overview is Erik's own page: a greeting and his invoices, and a stranger is sent to sign in", async () => {
  const { url } = await serve("vulnerable", vulnerablePolicy);
  assert.equal((await fetch(`${url}/overview`, { redirect: "manual" })).status, 303);
  const cookie = (await fetch(`${url}/login`, form(ERIK_FORM))).headers.getSetCookie()[0]!.split(";")[0]!;
  const page = await (await fetch(`${url}/overview`, { headers: { cookie } })).text();
  assert.match(page, /Welcome back, Erik/);
  assert.match(page, /NV-2021-0187/);
});

test("fixed: a plain GET on the Wi-Fi is a 308 to the same path on HTTPS, before anything is read", async () => {
  const { url } = await serve("fixed", fixedPolicy, true);
  const res = await fetch(`${url}/invoices?x=1`, { redirect: "manual", headers: { cookie: "nordvik_portal_session=aa" } });
  assert.equal(res.status, 308);
  assert.equal(res.headers.get("location"), `https://${WIFI_HOST}${BASE}/invoices?x=1`);
  assert.equal(res.headers.get("set-cookie"), null);
});

test("fixed: a plain POST on the Wi-Fi is a 403 and signs nobody in", async () => {
  const { url } = await serve("fixed", fixedPolicy, true);
  const res = await fetch(`${url}/login`, form(ERIK_FORM));
  assert.equal(res.status, 403);
  assert.equal(res.headers.get("set-cookie"), null);
  assert.doesNotMatch(await res.text(), /lingonberry|session/i);
});

test("fixed: the early guard rejects a POST without reading its body", async () => {
  // Past a body the parser would refuse (limit 16 KiB) the guard still answers 403, not 413: it never reads it.
  const { url } = await serve("fixed", fixedPolicy, true);
  const res = await fetch(`${url}/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "x=" + "a".repeat(40_000) });
  assert.equal(res.status, 403);
});

test("fixed through the gateway (the Victim pane) is not redirected: the lab's own channel", async () => {
  const url = await serveGateway("fixed", fixedPolicy);
  assert.equal((await fetch(`${url}/login`)).status, 200);
});

test("fixed: the Secure cookie is set, and the sign-in form posts to its own HTTPS address", async () => {
  const url = await serveGateway("fixed", fixedPolicy);
  const res = await fetch(`${url}/login`, form(ERIK_FORM));
  assert.equal(res.status, 303);
  assert.match(res.headers.getSetCookie()[0]!, /^nordvik_portal_session=[0-9a-f]{64}; Path=\/v\/cleartext-login\/fixed\/; HttpOnly; Secure; SameSite=Lax$/);
});

test("fixed: HSTS is sent on HTTPS only, never on plain HTTP (a browser would ignore it there)", () => {
  // A TLS request is simulated with a stand-in request object: the guard reads the socket's `encrypted` flag.
  const set: Record<string, string> = {};
  let nexted = false;
  const guard = transportGuard(fixedPolicy);
  const req = { method: "GET", originalUrl: `${BASE}/login`, socket: { localPort: 443, encrypted: true } };
  const res = { setHeader: (k: string, v: string) => (set[k] = v) };
  guard(req as never, res as never, () => (nexted = true));
  assert.equal(nexted, true);
  assert.equal(set["Strict-Transport-Security"], "max-age=31536000; includeSubDomains");
  const plain: Record<string, string> = {};
  guard({ method: "GET", originalUrl: `${BASE}/login`, socket: { localPort: 80 } } as never, { setHeader: (k: string, v: string) => (plain[k] = v), redirect: () => {} } as never, () => {});
  assert.equal(plain["Strict-Transport-Security"], undefined);
});

test("vulnerable and naive never redirect and never send HSTS, even on the Wi-Fi", async () => {
  for (const [mode, policy] of [["vulnerable", vulnerablePolicy], ["naive", naivePolicy]] as const) {
    const { url } = await serve(mode, policy, true);
    const res = await fetch(`${url}/login`, { redirect: "manual" });
    assert.equal(res.status, 200, mode);
    assert.equal(res.headers.get("strict-transport-security"), null, mode);
  }
});
