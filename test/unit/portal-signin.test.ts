import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import type pg from "pg";
import { createPortal } from "../../targets/portal/src/account.ts";
import type { PortalOptions } from "../../targets/portal/src/account.ts";
import { issueCode } from "../../targets/portal/src/mfa.ts";
import { createSessions } from "../../targets/portal/src/session.ts";
import { sendMail } from "../../targets/portal/src/mailer.ts";
import { createFormTokens, createNoticeCap } from "../../targets/portal/src/variants/credential-stuffing/stuffing.ts";
import type { PortalDeps } from "../../targets/portal/src/variants/index.ts";
import { invoicesPage, withCarry } from "../../targets/portal/src/views.ts";

// The portal's A07 seams (sign-in, gate, transport, reset mail) against a stand-in database.

type Answer = (sql: string, params: unknown[]) => unknown[];

const deps = (answer: Answer = () => []): PortalDeps => ({
  db: {
    query: async (sql: string, params: unknown[] = []) => {
      const rows = answer(sql, params);
      return { rows, rowCount: rows.length };
    },
  } as unknown as pg.Pool,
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
      if (sql.includes("crypt($2, COALESCE(c.password_hash, $3))")) return params[0] === "erik.lund" ? [{ id: 2, username: "erik.lund", role: "customer", email: "erik.lund@nordvik.example" }] : [];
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
  // Browsers read a backslash as a slash and drop leading whitespace: these name another origin too.
  for (const other of ["\\\\elsewhere.example/x", "/\\elsewhere.example/x", "\\/elsewhere.example/x", " //elsewhere.example/x", "\t/\\elsewhere.example", " https://elsewhere.example/", "/\t/evil.example/x", "/\n/evil.example", "\\\t\\evil.example", "ht\ttps://evil.example/"]) {
    assert.equal(withCarry(other, carry), other, JSON.stringify(other));
  }
  assert.equal(withCarry("/v/x/fixed/invoices", carry), `/v/x/fixed/invoices?${carry}`);
  assert.equal(withCarry("login#top", carry), `login?${carry}#top`);
  assert.equal(withCarry("login", undefined), "login");
});

test("issueCode traces its INSERT with the code masked, never the live value", async () => {
  const events: string[] = [];
  const queries: unknown[][] = [];
  const d = deps((_sql, params) => {
    queries.push(params);
    return [];
  });
  d.trace = (e) => void events.push(String(e.detail));
  await issueCode(d, { id: 2, username: "erik.lund", role: "customer", email: "erik.lund@nordvik.example" }, "417");
  assert.deepEqual(queries[0], ["test-variant/fixed", 2, "417"], "the database gets the real code");
  const sql = events.find((e) => e.startsWith("INSERT INTO mfa_codes"));
  assert.ok(sql, events.join("\n"));
  assert.match(sql, /-- params: \["test-variant\/fixed",2,"•••"\]/);
  for (const e of events) assert.ok(!e.includes("417"), `no trace shows the code: ${e}`);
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

/** A stand-in mail service that records each message and answers after `delayMs`. */
async function mailCatcher(delayMs = 0) {
  const got: unknown[] = [];
  const mail = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      got.push(JSON.parse(body));
      setTimeout(() => res.writeHead(202).end("{}"), delayMs);
    });
  });
  mail.listen(0, "127.0.0.1");
  await new Promise((r) => mail.once("listening", r));
  servers.push(mail);
  process.env["MAIL_URL"] = `http://127.0.0.1:${(mail.address() as AddressInfo).port}/api/messages`;
  return got;
}

const until = async (ok: () => boolean, ms = 2000) => {
  const deadline = Date.now() + ms;
  while (!ok() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
};

test("the built-in reset answers before it sends the mail, so a registered address takes no longer", async () => {
  const got = await mailCatcher(800);
  try {
    const { url } = await serve(deps((sql) => (sql.includes("INSERT INTO password_resets") ? [{ email: "anna.berg@nordvik.example", code: "123456" }] : [])));
    const start = performance.now();
    const res = await fetch(`${url}/reset`, { method: "POST", body: new URLSearchParams({ address: "anna.berg@nordvik.example" }) });
    await res.text();
    const ms = performance.now() - start;
    assert.equal(res.status, 200);
    assert.ok(ms < 400, `answered in ${ms.toFixed(0)} ms, not after the mail service's 800`);
    await until(() => got.length === 1);
    assert.equal(got.length, 1, "the mail still goes out");
  } finally {
    delete process.env["MAIL_URL"];
  }
});

test("a mail service that is down or slow never breaks the reset page", async () => {
  process.env["MAIL_URL"] = "http://127.0.0.1:1/api/messages";
  const notes: string[] = [];
  try {
    const d = deps((sql) => (sql.includes("INSERT INTO password_resets") ? [{ email: "anna.berg@nordvik.example", code: "123456" }] : []));
    d.trace = (e) => void notes.push(String(e.detail));
    const { url } = await serve(d);
    const res = await fetch(`${url}/reset`, { method: "POST", body: new URLSearchParams({ address: "anna.berg@nordvik.example" }) });
    assert.equal(res.status, 200);
    await until(() => notes.some((n) => n.startsWith("mail to anna.berg@nordvik.example failed: ")));
    assert.ok(notes.some((n) => n.startsWith("mail to anna.berg@nordvik.example failed: ")), notes.join("\n"));
  } finally {
    delete process.env["MAIL_URL"];
  }
});

test("admitted goes through the transport and the gate", async () => {
  const { portal } = await serve(deps());
  const half = portal.sessions.create({ id: 2, username: "erik.lund", role: "customer", stage: "code" });
  const full = portal.sessions.create({ id: 2, username: "erik.lund", role: "customer" });
  const req = (token: string) => ({ headers: { cookie: `${COOKIE}=${token}` } }) as unknown as Parameters<typeof portal.admitted>[0];
  assert.equal(portal.admitted(req(half)), undefined, "a session with its code pending is not admitted");
  assert.equal(portal.admitted(req(full))?.username, "erik.lund");
  assert.equal(portal.admitted(req("c".repeat(64))), undefined);
  const gated = await serve(deps(), { gate: () => false });
  const t = gated.portal.sessions.create({ id: 2, username: "erik.lund", role: "customer" });
  assert.equal(gated.portal.admitted(req(t)), undefined, "a lesson's gate decides");
});

test("the built-in reset mails the code to the stored address, never to the one in the request", async () => {
  const got = await mailCatcher();
  try {
    // The stand-in database matches any address to Anna, as a case-insensitive lookup might.
    const { url } = await serve(deps((sql) => (sql.includes("INSERT INTO password_resets") ? [{ email: "anna.berg@nordvik.example", code: "123456" }] : [])));
    const res = await fetch(`${url}/reset`, { method: "POST", body: new URLSearchParams({ address: "attacker@evil.example" }) });
    assert.equal(res.status, 200);
    await until(() => got.length > 0);
    assert.deepEqual(got, [
      { from: "Nordvik <no-reply@nordvik.example>", to: "anna.berg@nordvik.example", subject: "Your Nordvik reset code", text: "Your code is 123456. It is valid for 15 minutes." },
    ]);
  } finally {
    delete process.env["MAIL_URL"];
  }
});

test("credential-stuffing form tokens: single use, expire, and a flood only pushes out the oldest", async () => {
  const tokens = createFormTokens(3, 50);
  const a = tokens.issue();
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.equal(tokens.take(a), true);
  assert.equal(tokens.take(a), false, "used up");
  assert.equal(tokens.take(""), false);
  const old = tokens.issue();
  const kept = [tokens.issue(), tokens.issue(), tokens.issue()];
  assert.equal(tokens.take(old), false, "the oldest went when a fourth was issued");
  for (const t of kept) assert.equal(tokens.take(t), true);
  const late = tokens.issue();
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(tokens.take(late), false, "expired");
});

test("credential-stuffing breach notices: one per customer per window, in a bounded store", async () => {
  const cap = createNoticeCap(2, 50);
  assert.equal(cap.first(4), true);
  assert.equal(cap.first(4), false, "the second attempt in the window sends nothing");
  assert.equal(cap.first(5), true, "another customer gets their own");
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(cap.first(4), true, "a new window, a new notice");
  assert.equal(cap.first(6), true);
  assert.equal(cap.first(7), true, "the store stays at 2: the oldest goes");
  assert.equal(cap.first(4), true, "4 was the oldest and was pushed out");
});

test("sendMail never rejects, even when the mail service is down and the tracer throws", async () => {
  process.env["MAIL_URL"] = "http://127.0.0.1:1/api/messages";
  try {
    const ctx = { variant: "credential-stuffing", mode: "fixed" as const, trace: () => { throw new Error("tracer down"); } };
    await assert.doesNotReject(sendMail(ctx, { to: "sofia.nyman@nordvik.example", subject: "s", text: "t" }));
    delete process.env["MAIL_URL"];
    await assert.doesNotReject(sendMail(ctx, { to: "sofia.nyman@nordvik.example", subject: "s", text: "t" }));
  } finally {
    delete process.env["MAIL_URL"];
  }
});

test("CR1: the built-in reset's code step gives one answer for no live code and a wrong code", async () => {
  // No live code: the address is unknown, or its code expired or was used up.
  const none = await serve(deps(() => []));
  const unknown = await fetch(`${none.url}/reset`, { method: "POST", body: new URLSearchParams({ address: "nobody@nordvik.example", code: "123456", secret: "x-new" }) });
  // A live code, but not this one.
  const live = await serve(deps((sql) => (sql.includes("UPDATE password_resets r SET attempts") ? [{ id: 1, code: "654321", customer_id: 3 }] : [])));
  const wrong = await fetch(`${live.url}/reset`, { method: "POST", body: new URLSearchParams({ address: "anna.berg@nordvik.example", code: "123456", secret: "x-new" }) });
  const message = (page: string) => /<p class="alert" role="alert">([^<]*)<\/p>/.exec(page)?.[1];
  const [a, b] = [message(await unknown.text()), message(await wrong.text())];
  assert.equal(a, "That code is wrong or has expired. Ask for a new one.");
  assert.equal(b, a, "a known address with a wrong code answers like an unknown one");
});

test("CR3/CR3b: a reset code belongs to its mode, but the cap on asking counts every mode's codes", async () => {
  const seen: Array<{ sql: string; params: unknown[] }> = [];
  const { url } = await serve(
    deps((sql, params) => {
      seen.push({ sql, params });
      return [];
    }),
  );
  await (await fetch(`${url}/reset`, { method: "POST", body: new URLSearchParams({ address: "anna.berg@nordvik.example" }) })).text();
  await (await fetch(`${url}/reset`, { method: "POST", body: new URLSearchParams({ address: "anna.berg@nordvik.example", code: "123456", secret: "x" }) })).text();
  const ask = seen.find((q) => q.sql.includes("INSERT INTO password_resets"));
  const check = seen.find((q) => q.sql.includes("UPDATE password_resets r SET attempts"));
  assert.ok(ask && check, seen.map((q) => q.sql).join("\n"));
  for (const q of [ask, check]) assert.ok(q.params.includes("test-variant/fixed"), `${q.sql}: ${JSON.stringify(q.params)}`);
  assert.match(check.sql, /r\.scope = \$1/, "only this mode's code is checked");
  assert.match(ask.sql, /INSERT INTO password_resets \(scope, customer_id, code\)/);
  assert.doesNotMatch(ask.sql, /r\.scope/, "the cap counts the customer's codes in every mode");
});

/** A stand-in database for a right reset code: the code check, the use, then whatever `extra` answers. */
const rightCode = (log: string[], extra: (sql: string) => unknown[] = () => []) =>
  deps((sql) => {
    log.push(sql);
    if (sql.includes("UPDATE password_resets r SET attempts")) return [{ id: 7, code: "123456", customer_id: 3 }];
    if (sql.includes("SET used_at = now() WHERE id")) return [{}];
    return extra(sql);
  });

test("SEC3b/SEC3c: a reset revokes the customer's remember-me tokens in every mode, between two session sweeps", async () => {
  const log: string[] = [];
  const { portal, url } = await serve(rightCode(log));
  const before = portal.sessions.create({ id: 3, username: "anna.berg", role: "customer" });
  const res = await fetch(`${url}/reset`, { method: "POST", body: new URLSearchParams({ address: "anna.berg@nordvik.example", code: "123456", secret: "a-new-one" }) });
  assert.match(await res.text(), /Your password has been changed/);
  const revoke = log.findIndex((s) => s === "DELETE FROM remember_tokens WHERE customer_id = $1");
  const changed = log.findIndex((s) => s.startsWith("UPDATE customers SET password_hash"));
  assert.ok(revoke > changed && changed >= 0, log.join("\n"));
  assert.equal(portal.sessions.get(before), undefined);
});

test("SEC3c: when the tokens can't be revoked, the reset says so and still ends the sessions", async () => {
  const log: string[] = [];
  const { portal, url } = await serve(
    rightCode(log, (sql) => {
      if (sql.startsWith("DELETE FROM remember_tokens")) throw new Error("connection lost");
      return [];
    }),
  );
  const before = portal.sessions.create({ id: 3, username: "anna.berg", role: "customer" });
  const res = await fetch(`${url}/reset`, { method: "POST", body: new URLSearchParams({ address: "anna.berg@nordvik.example", code: "123456", secret: "a-new-one" }) });
  const page = await res.text();
  assert.equal(res.status, 500);
  assert.doesNotMatch(page, /Your password has been changed/);
  assert.match(page, /Something went wrong\. Please try again\./);
  assert.equal(portal.sessions.get(before), undefined, "the sessions end anyway");
});

test("CR4: a sign-in that throws after starting a session ends that session and clears its cookie", async () => {
  let token = "";
  const { portal, url } = await serve(deps(), {
    signIn: async (_req, _res, kit) => {
      token = kit.start({ id: 2, username: "erik.lund", role: "customer", email: "erik.lund@nordvik.example" });
      throw new Error("database went away");
    },
  });
  const res = await fetch(`${url}/login`, { method: "POST", redirect: "manual", body: new URLSearchParams({ customer: "erik.lund", secret: "x" }) });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Something went wrong\. Please try again\./);
  assert.ok(token);
  assert.equal(portal.sessions.get(token), undefined, "the half-made session is gone");
  const cookies = res.headers.getSetCookie().filter((c) => c.startsWith(`${COOKIE}=`));
  assert.match(cookies.at(-1)!, new RegExp(`^${COOKIE}=;`), cookies.join(" | "));
});

test("SEC2: the shared password check runs bcrypt once for a known and an unknown name alike", async () => {
  const seen: Array<{ sql: string; params: unknown[] }> = [];
  const { url } = await serve(
    deps((sql, params) => {
      seen.push({ sql, params });
      return [];
    }),
  );
  for (const customer of ["erik.lund", "nobody.here"]) {
    await (await fetch(`${url}/login`, { method: "POST", redirect: "manual", body: new URLSearchParams({ customer, secret: "wrong-guess" }) })).text();
  }
  const checks = seen.filter((q) => q.sql.includes("crypt("));
  assert.equal(checks.length, 2, seen.map((q) => q.sql).join("\n"));
  assert.equal(checks[0]!.sql, checks[1]!.sql, "one statement for both");
  for (const q of checks) {
    assert.match(q.sql, /COALESCE\(c\.password_hash, \$3\)/, "a name nobody has is checked against the dummy hash");
    assert.match(String(q.params[2]), /^\$2a\$08\$/, "the dummy hash has the customers' algorithm and cost");
  }
  assert.equal(seen.length, 2, "no second query: the check returns the email too");
});
