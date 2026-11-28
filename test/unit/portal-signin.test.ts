import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import type pg from "pg";
import { createPortal } from "../../targets/portal/src/account.ts";
import type { PortalOptions } from "../../targets/portal/src/account.ts";
import { createSessions } from "../../targets/portal/src/session.ts";
import type { PortalDeps } from "../../targets/portal/src/variants/index.ts";
import { invoicesPage, withCarry } from "../../targets/portal/src/views.ts";

// The portal's A07 seams (sign-in, gate, transport, reset mail) against a stand-in database.

type Answer = (sql: string, params: unknown[]) => unknown[];

const deps = (answer: Answer = () => []): PortalDeps => ({
  db: { query: async (sql: string, params: unknown[] = []) => ({ rows: answer(sql, params), rowCount: answer(sql, params).length }) } as unknown as pg.Pool,
  trace: () => {},
  variant: "test-variant",
  mode: "fixed",
});

const servers: Array<{ close(): void }> = [];
after(() => {
  for (const s of servers) s.close();
});

async function serve(d: PortalDeps, opts: PortalOptions = {}) {
  const portal = createPortal(d, opts);
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use(portal.base, portal.router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  servers.push(server);
  return { portal, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${portal.base}` };
}

const COOKIE = "nordvik_portal_session";

test("the default gate refuses a session that still needs its code and admits a full one", async () => {
  const { portal, url } = await serve(deps());
  const half = portal.sessions.create({ id: 2, username: "erik.lund", role: "customer", stage: "code" });
  const full = portal.sessions.create({ id: 2, username: "erik.lund", role: "customer" });
  const refused = await fetch(`${url}/invoices`, { redirect: "manual", headers: { cookie: `${COOKIE}=${half}` } });
  assert.equal(refused.status, 303);
  assert.equal(refused.headers.get("location"), `${portal.base}/login`);
  const admitted = await fetch(`${url}/invoices`, { redirect: "manual", headers: { cookie: `${COOKIE}=${full}` } });
  assert.equal(admitted.status, 200);
  assert.match(await admitted.text(), /Welcome back, erik\.lund/);
  // promote clears the stage, so the gate lets the first session in too.
  portal.sessions.promote(half);
  assert.equal((await fetch(`${url}/invoices`, { redirect: "manual", headers: { cookie: `${COOKIE}=${half}` } })).status, 200);
});

test("refuse with form: false renders no form and no hidden input, only a Try again link", async () => {
  const { url } = await serve(deps(), { signIn: async (_req, _res, kit) => kit.refuse("Your sign-in form has expired.", { form: false, status: 403 }) });
  const res = await fetch(`${url}/login`, { method: "POST", redirect: "manual", body: new URLSearchParams({ customer: "erik.lund", secret: "x", next: "admin" }) });
  assert.equal(res.status, 403);
  const page = await res.text();
  assert.match(page, /Your sign-in form has expired\./);
  assert.doesNotMatch(page, /<form/);
  assert.doesNotMatch(page, /type="hidden"/);
  assert.match(page, /<a [^>]*href="\/v\/test-variant\/fixed\/login"[^>]*>Try again<\/a>/);
});

test("the default sign-in checks the password and lands on the role's page", async () => {
  const { url } = await serve(
    deps((sql, params) => {
      if (sql.includes("crypt($2, password_hash)")) return params[0] === "erik.lund" ? [{ id: 2, username: "erik.lund", role: "customer" }] : [];
      if (sql.includes("SELECT email FROM customers")) return [{ email: "erik.lund@nordvik.example" }];
      return [];
    }),
  );
  const ok = await fetch(`${url}/login`, { method: "POST", redirect: "manual", body: new URLSearchParams({ customer: "erik.lund", secret: "x" }) });
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get("location"), "invoices");
  assert.match(ok.headers.getSetCookie()[0]!, /^nordvik_portal_session=[0-9a-f]{64}; Path=\/v\/test-variant\/fixed\//);
  const bad = await fetch(`${url}/login`, { method: "POST", redirect: "manual", body: new URLSearchParams({ customer: "nobody", secret: "x" }) });
  assert.equal(bad.status, 200);
  assert.match(await bad.text(), /Invalid username or password\./);
});

test("with nav.carry, every href and action of the invoices page carries it", () => {
  const carry = `sid=${"a".repeat(64)}`;
  const page = invoicesPage(
    { base: "/v/x/fixed", carry, user: { username: "erik.lund", role: "customer" }, links: [{ href: "/v/x/fixed/account", label: "Account" }] },
    [{ number: "NV-1", description: "d", amount_sek: 1, status: "open", issued: "2021-01-01" }],
    1,
    { linkTo: () => "/v/x/fixed/invoices/1?view=full" },
  );
  const urls = [...page.matchAll(/\b(?:href|action)="([^"]*)"/g)].map((m) => m[1]!).filter((u) => !u.startsWith("/static/"));
  assert.ok(urls.length >= 5, urls.join(" "));
  for (const u of urls) assert.ok(u.includes(carry), `${u} carries the session`);
  assert.ok(urls.includes(`/v/x/fixed/invoices/1?view=full&amp;${carry}`) || urls.includes(`/v/x/fixed/invoices/1?view=full&${carry}`), urls.join(" "));
  // Links to another origin would not carry it.
  assert.equal(withCarry("http://127.0.0.1:8091/x", carry), "http://127.0.0.1:8091/x");
  assert.equal(withCarry("//elsewhere.example/x", carry), "//elsewhere.example/x");
  assert.equal(withCarry("login#top", carry), `login?${carry}#top`);
  assert.equal(withCarry("login", undefined), "login");
});

test("adopt on an unknown token creates it; issued is false for a token never created", () => {
  const s = createSessions();
  const unknown = "b".repeat(64);
  assert.equal(s.issued(unknown), false);
  const anon = s.createAnonymous();
  assert.equal(s.issued(anon), true);
  assert.equal(s.get(anon), undefined, "an anonymous session has no user");
  s.adopt(unknown, { id: 3, username: "anna.berg", role: "customer" });
  assert.equal(s.issued(unknown), true);
  assert.equal(s.get(unknown)?.username, "anna.berg");
  assert.match(s.get(unknown)!.csrf, /^[0-9a-f]{64}$/);
  s.adopt(anon, { id: 2, username: "erik.lund", role: "customer", stage: "code" });
  assert.equal(s.get(anon)?.stage, "code");
});

test("the built-in reset mails the code to the stored address, never to the one in the request", async () => {
  const got: unknown[] = [];
  const mail = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      got.push(JSON.parse(body));
      res.writeHead(202).end("{}");
    });
  });
  mail.listen(0, "127.0.0.1");
  await new Promise((r) => mail.once("listening", r));
  servers.push(mail);
  process.env["MAIL_URL"] = `http://127.0.0.1:${(mail.address() as AddressInfo).port}/api/messages`;
  try {
    // The stand-in database matches any address to Anna, as a case-insensitive lookup might.
    const { url } = await serve(deps((sql) => (sql.includes("INSERT INTO password_resets") ? [{ email: "anna.berg@nordvik.example", code: "123456" }] : [])));
    const res = await fetch(`${url}/reset`, { method: "POST", body: new URLSearchParams({ address: "attacker@evil.example" }) });
    assert.equal(res.status, 200);
    assert.deepEqual(got, [
      { from: "Nordvik <no-reply@nordvik.example>", to: "anna.berg@nordvik.example", subject: "Your Nordvik reset code", text: "Your code is 123456. It is valid for 15 minutes." },
    ]);
  } finally {
    delete process.env["MAIL_URL"];
  }
});
