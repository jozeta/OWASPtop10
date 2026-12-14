// API4:2023 sms-cost-amplification: the portal's "text me a sign-in code" API, its plumbing (the same in every mode) and
// each mode's policy, against a stand-in database and a stub SMS provider. The texted code never shows up in a trace
// (P-F8, T3-2), failed code tries are capped (P-F20), Naive's trust proxy stays inside its own sub-app (T3-1).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express from "express";
import type { Request } from "express";
import type pg from "pg";
import { CHECK_SQL } from "../../targets/portal/src/account.ts";
import type { TraceEvent } from "../../packages/trace/src/types.ts";
import type { Mode } from "../../packages/trace/src/types.ts";
import { sekOre } from "../../targets/portal/src/variants/sms-cost-amplification/provider.ts";
import type { SmsProvider, Usage } from "../../targets/portal/src/variants/sms-cost-amplification/provider.ts";
import {
  BILL_PHONES_SQL,
  CODE_STATE_SQL,
  COUNT_CLIENT_SQL,
  COUNT_CUSTOMER_SQL,
  COUNT_TODAY_SQL,
  FAILED_TRIES_CAP,
  INSERT_SQL,
  LOCK_SQL,
  PHONE_SQL,
  SMS_TEXT,
  TRY_SQL,
  USE_SQL,
  parseSmsRequest,
  smsRouter,
} from "../../targets/portal/src/variants/sms-cost-amplification/sms.ts";
import type { SentLog, SmsPolicy } from "../../targets/portal/src/variants/sms-cost-amplification/sms.ts";
import { policy as vulnerable } from "../../targets/portal/src/variants/sms-cost-amplification/vulnerable.ts";
import { policy as naive } from "../../targets/portal/src/variants/sms-cost-amplification/naive.ts";
import { policy as fixed } from "../../targets/portal/src/variants/sms-cost-amplification/fixed.ts";
import { VARIANTS } from "../../targets/portal/src/variants/index.ts";

const VARIANT = "sms-cost-amplification";

test("parseSmsRequest takes exactly one customer name, and nothing else (Review Focus 2)", () => {
  assert.deepEqual(parseSmsRequest({ customer: "erik.lund" }), { customer: "erik.lund" });
  assert.deepEqual(parseSmsRequest({ customer: "x".repeat(64) }), { customer: "x".repeat(64) });
  assert.deepEqual(parseSmsRequest({ customer: "nobody-at_all.9" }), { customer: "nobody-at_all.9" });
  const bad: unknown[] = [
    undefined,
    null,
    "erik.lund",
    42,
    [],
    ["erik.lund"],
    {},
    { customer: ["erik.lund"] },
    { customer: 42 },
    { customer: null },
    { customer: "" },
    { customer: "x".repeat(65) },
    { customer: "Erik.Lund" },
    { customer: "erik lund" },
    { customer: "erik.lund\n" },
    { customer: "erik.lund", phone: "+46700000000" },
    { name: "erik.lund" },
    Object.create({ customer: "erik.lund" }),
    JSON.parse('{"__proto__":{"customer":"erik.lund"}}'),
  ];
  for (const b of bad) assert.equal(parseSmsRequest(b), null, JSON.stringify(b) ?? String(b));
});

/** A SentLog that answers fixed counts and records what was asked. */
function log(counts: { client?: number; customer?: number; today?: number }) {
  const asked: string[] = [];
  const sent: SentLog = {
    byClient: async (client, minutes) => (asked.push(`client ${client} ${minutes}`), counts.client ?? 0),
    byCustomer: async (id, minutes) => (asked.push(`customer ${id} ${minutes}`), counts.customer ?? 0),
    today: async () => (asked.push("today"), counts.today ?? 0),
  };
  return { sent, asked };
}
const request = (ip: string) => ({ ip }) as unknown as Request;

test("vulnerable: every request may text", async () => {
  for (const counts of [{}, { client: 1000, customer: 1000, today: 1000 }]) assert.equal(await vulnerable.mayText(request("10.68.0.20"), 2, log(counts).sent), true);
  assert.equal(vulnerable.configure, undefined);
});

test("naive: five a minute by the request's address, never by the customer", async () => {
  const four = log({ client: 4, customer: 1000, today: 1000 });
  assert.equal(await naive.mayText(request("10.0.0.7"), 2, four.sent), true);
  assert.deepEqual(four.asked, ["client 10.0.0.7 1"]);
  const five = log({ client: 5 });
  assert.equal(await naive.mayText(request("10.0.0.7"), 2, five.sent), false);
  assert.deepEqual(five.asked, ["client 10.0.0.7 1"]);
});

test("naive's configure turns on trust proxy on the app it is given; fixed has no configure", () => {
  const app = express();
  assert.equal(app.get("trust proxy"), false);
  naive.configure!(app);
  assert.equal(app.get("trust proxy"), true);
  assert.equal(fixed.configure, undefined);
});

test("fixed: three a customer in fifteen minutes and twenty a day, whatever the address", async () => {
  const cases: Array<[{ customer: number; today: number }, boolean]> = [
    [{ customer: 2, today: 19 }, true],
    [{ customer: 3, today: 0 }, false],
    [{ customer: 0, today: 20 }, false],
    [{ customer: 0, today: 0 }, true],
  ];
  for (const [counts, may] of cases) {
    const l = log({ ...counts, client: 1000 });
    assert.equal(await fixed.mayText(request("10.0.0.7"), 2, l.sent), may, JSON.stringify(counts));
    assert.ok(!l.asked.some((a) => a.startsWith("client")), "never the address");
    assert.ok(l.asked.includes("customer 2 15"), "per customer, over 15 minutes");
  }
});

test("sekOre: kronor with a space for thousands, two öre digits", () => {
  assert.equal(sekOre(0), "0.00 SEK");
  assert.equal(sekOre(89), "0.89 SEK");
  assert.equal(sekOre(267), "2.67 SEK");
  assert.equal(sekOre(22250), "222.50 SEK");
  assert.equal(sekOre(22695), "226.95 SEK");
  assert.equal(sekOre(123456), "1 234.56 SEK");
});

// The stand-in database: the statements the lesson runs, nothing else (anything unknown fails the test).
interface Send {
  id: number;
  scope: string;
  customer_id: number;
  client: string;
  code: string;
  attempts: number;
  sent_at: number;
  used_at: number | null;
}
const CUSTOMERS = [
  { id: 1, username: "admin", full_name: "Nordvik Administration", role: "admin", email: "admin@nordvik.example" },
  { id: 2, username: "erik.lund", full_name: "Erik Lund", role: "customer", email: "erik.lund@nordvik.example" },
  { id: 3, username: "anna.berg", full_name: "Anna Berg", role: "customer", email: "anna.berg@nordvik.example" },
];
const PASSWORDS = new Map([
  ["admin", "nordvik-admin-demo-only"], // secret-scan:allow
  ["anna.berg", "midsommar-pole-7"], // secret-scan:allow
]);
const PHONES = new Map([
  [2, "+46701740606"],
  [3, "+46701740607"],
]);

function fakeDb() {
  const sends: Send[] = [];
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const of = (scope: unknown, id: unknown) => sends.filter((s) => s.scope === scope && s.customer_id === id);
  const answer = (sql: string, params: unknown[]): unknown[] => {
    calls.push({ sql, params });
    const [scope] = params;
    switch (sql) {
      case "BEGIN":
      case "COMMIT":
      case "ROLLBACK":
      case LOCK_SQL:
        return [];
      case PHONE_SQL: {
        const c = CUSTOMERS.find((x) => x.username === params[1]);
        return c && PHONES.has(c.id) ? [{ id: c.id, phone: PHONES.get(c.id) }] : [];
      }
      case COUNT_CLIENT_SQL:
        return [{ n: sends.filter((s) => s.scope === scope && s.client === params[1] && s.sent_at > Date.now() - Number(params[2]) * 60_000).length }];
      case COUNT_CUSTOMER_SQL:
        return [{ n: of(scope, params[1]).filter((s) => s.sent_at > Date.now() - Number(params[2]) * 60_000).length }];
      case COUNT_TODAY_SQL:
        return [{ n: sends.filter((s) => s.scope === scope).length }];
      case INSERT_SQL:
        sends.push({ id: sends.length + 1, scope: String(scope), customer_id: Number(params[1]), client: String(params[2]), code: String(params[3]), attempts: 0, sent_at: Date.now(), used_at: null });
        return [];
      case CODE_STATE_SQL: {
        const c = CUSTOMERS.find((x) => x.username === params[1]);
        if (!c) return [];
        const mine = of(scope, c.id);
        const newest = mine.at(-1);
        const failed = mine.reduce((n, s) => n + s.attempts, 0) - mine.filter((s) => s.used_at !== null).length;
        return [
          {
            customer_id: c.id,
            username: c.username,
            role: c.role,
            email: c.email,
            failed,
            id: newest?.id ?? null,
            code: newest?.code ?? null,
            attempts: newest?.attempts ?? null,
            live: newest ? newest.used_at === null && newest.sent_at > Date.now() - 10 * 60_000 : null,
          },
        ];
      }
      case TRY_SQL:
        sends.find((s) => s.id === params[0])!.attempts++;
        return [];
      case USE_SQL: {
        const s = sends.find((x) => x.id === params[0] && x.used_at === null);
        if (s) s.used_at = Date.now();
        return s ? [{ id: s.id }] : [];
      }
      case BILL_PHONES_SQL:
        return [...PHONES].map(([id, phone]) => ({ phone, full_name: CUSTOMERS.find((c) => c.id === id)!.full_name }));
      case CHECK_SQL: {
        // Two demo passwords (admin, and Anna as a customer); every other secret is wrong.
        const c = CUSTOMERS.find((x) => x.username === params[0]);
        return c && PASSWORDS.get(c.username) === params[1] ? [{ id: c.id, username: c.username, role: c.role, email: c.email }] : [];
      }
      default:
        throw new Error(`unexpected SQL: ${sql}`);
    }
  };
  const query = async (sql: string, params: unknown[] = []) => {
    const rows = answer(sql, params);
    return { rows, rowCount: rows.length };
  };
  const db = { query, connect: async () => ({ query, release() {} }) } as unknown as pg.Pool;
  return { db, sends, calls };
}

/** A provider that answers `answer` to every send, and records the texts it was given. */
function stubProvider(answer: "sent" | "refused" | "down" = "sent", bill: Usage | null = null) {
  const texts: string[] = [];
  const provider: SmsProvider = {
    send: async (_mode, to, text) => (texts.push(`${to} ${text}`), answer),
    usage: async () => bill,
  };
  return { provider, texts };
}

const servers: Array<{ close(): void }> = [];
after(() => {
  for (const s of servers) s.close();
});

async function serve(mode: Mode, policy: SmsPolicy, provider: SmsProvider) {
  const db = fakeDb();
  const events: TraceEvent[] = [];
  const deps = { db: db.db, trace: (e: Omit<TraceEvent, "service" | "at">) => void events.push({ ...e, service: "portal", at: 0 }), variant: VARIANT, mode };
  const router = smsRouter(deps, policy, provider);
  // A parent route after the API's sub-app: it must see the socket's address, whatever the sub-app trusts (T3-1).
  router.get("/__ip", (req, res) => {
    res.type("text").send(req.ip ?? "");
  });
  const app = express();
  app.use(express.urlencoded({ extended: false, limit: "16kb" }));
  const base = `/v/${VARIANT}/${mode}`;
  app.use(base, router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  servers.push(server);
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${base}`, db, events };
}

const askJson = (url: string, body: string, headers: Record<string, string> = {}) =>
  fetch(`${url}/api/sign-in/sms`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });
const signIn = (url: string, customer: string, secret: string) =>
  fetch(`${url}/login`, { method: "POST", redirect: "manual", body: new URLSearchParams({ customer, secret }) });

test("a text sent: 202 with the neutral body, one code stored for the customer's own number", async () => {
  const stub = stubProvider("sent");
  const { url, db } = await serve("vulnerable", vulnerable, stub.provider);
  const r = await askJson(url, '{"customer":"erik.lund"}');
  assert.equal(r.status, 202);
  assert.deepEqual(await r.json(), { status: SMS_TEXT.sent });
  assert.equal(SMS_TEXT.sent, "If the account has a phone number on file, we've texted it a code.");
  assert.equal(db.sends.length, 1);
  const code = db.sends[0]!.code;
  assert.match(code, /^\d{6}$/);
  assert.deepEqual(stub.texts, [`+46701740606 Your Nordvik sign-in code is ${code}. It expires in 10 minutes.`]);
  assert.equal(db.sends[0]!.client, "127.0.0.1");
  // An unknown name, and admin (no number): the same answer, nothing sent.
  for (const name of ["nobody", "admin"]) {
    const u = await askJson(url, JSON.stringify({ customer: name }));
    assert.equal(u.status, 202);
    assert.deepEqual(await u.json(), { status: SMS_TEXT.sent });
  }
  assert.equal(stub.texts.length, 1);
  assert.equal(db.sends.length, 1);
});

test("the provider down or refusing: 503 with the body Review Focus 3 names, and nothing recorded", async () => {
  for (const answer of ["down", "refused"] as const) {
    const { url, db } = await serve("fixed", fixed, stubProvider(answer).provider);
    const r = await askJson(url, '{"customer":"erik.lund"}');
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { error: "We couldn't send a code right now. Try again later." });
    assert.equal(db.sends.length, 0);
    assert.ok(!db.calls.some((c) => c.sql === INSERT_SQL), "no insert");
  }
});

test("a policy that says no: 429, nothing sent, nothing recorded", async () => {
  const stub = stubProvider("sent");
  const { url, db } = await serve("fixed", { mayText: async () => false }, stub.provider);
  const r = await askJson(url, '{"customer":"erik.lund"}');
  assert.equal(r.status, 429);
  assert.deepEqual(await r.json(), { error: "Too many codes requested. Try again later." });
  assert.equal(stub.texts.length, 0);
  assert.equal(db.sends.length, 0);
});

test("every bad body is a 400 JSON error, in every mode, and nothing is sent or recorded (Review Focus 2)", async () => {
  const MALFORMED = { error: 'Send {"customer": "<your customer name>"} as JSON.' };
  for (const [mode, policy] of [["vulnerable", vulnerable], ["naive", naive], ["fixed", fixed]] as const) {
    const stub = stubProvider("sent");
    const { url, db } = await serve(mode, policy, stub.provider);
    const bodies: Array<[string, Record<string, string>]> = [
      ["", {}],
      ["customer=erik.lund", { "content-type": "application/x-www-form-urlencoded" }],
      ['{"customer":["erik.lund"]}', {}],
      ['{"customer":42}', {}],
      [JSON.stringify({ customer: "x".repeat(65) }), {}],
      ['{"customer":"Erik.Lund"}', {}],
      ['{"customer":', {}],
      ['"erik.lund"', {}],
      [JSON.stringify({ customer: "erik.lund", pad: "x".repeat(2048) }), {}],
      ['{"customer":"erik.lund"}', { "content-type": "text/plain" }],
    ];
    for (const [body, headers] of bodies) {
      const r = await askJson(url, body, headers);
      assert.equal(r.status, 400, `${mode}: ${body.slice(0, 40)}`);
      assert.match(r.headers.get("content-type") ?? "", /^application\/json/);
      assert.deepEqual(await r.json(), MALFORMED);
    }
    assert.equal(stub.texts.length, 0, mode);
    assert.equal(db.sends.length, 0, mode);
  }
});

test("naive: X-Forwarded-For is the client inside the API only; a parent route after it sees the socket (T3-1, F10)", async () => {
  const { url, db } = await serve("naive", naive, stubProvider("sent").provider);
  for (let i = 1; i <= 6; i++) assert.equal((await askJson(url, '{"customer":"erik.lund"}', { "x-forwarded-for": `10.0.0.${i}` })).status, 202);
  assert.deepEqual(db.sends.map((s) => s.client), ["10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4", "10.0.0.5", "10.0.0.6"]);
  const long = "1".repeat(100);
  assert.equal((await askJson(url, '{"customer":"erik.lund"}', { "x-forwarded-for": long })).status, 202);
  assert.equal(db.sends.at(-1)!.client, "1".repeat(64), "cut to 64 characters");
  // Without the header, five a minute from the socket's address.
  const plain: number[] = [];
  for (let i = 0; i < 6; i++) plain.push((await askJson(url, '{"customer":"anna.berg"}')).status);
  assert.deepEqual(plain, [202, 202, 202, 202, 202, 429]);
  const after = await fetch(`${url}/__ip`, { headers: { "x-forwarded-for": "10.0.0.99" } });
  assert.equal(await after.text(), "127.0.0.1");
});

test("vulnerable and fixed ignore X-Forwarded-For", async () => {
  for (const [mode, policy] of [["vulnerable", vulnerable], ["fixed", fixed]] as const) {
    const { url, db } = await serve(mode, policy, stubProvider("sent").provider);
    assert.equal((await askJson(url, '{"customer":"erik.lund"}', { "x-forwarded-for": "10.0.0.7" })).status, 202);
    assert.equal(db.sends[0]!.client, "127.0.0.1", mode);
  }
});

test("fixed: three for one customer, then 429; another customer still gets theirs", async () => {
  const { url } = await serve("fixed", fixed, stubProvider("sent").provider);
  const statuses: number[] = [];
  for (let i = 0; i < 5; i++) statuses.push((await askJson(url, '{"customer":"erik.lund"}', { "x-forwarded-for": `10.0.0.${i}` })).status);
  assert.deepEqual(statuses, [202, 202, 202, 429, 429]);
  assert.equal((await askJson(url, '{"customer":"anna.berg"}')).status, 202);
});

/** Every trace event's detail, as the presenter's strip (and anyone reading the stream) would get it. */
const details = (events: TraceEvent[]) => events.map((e) => e.detail).join("\n");

test("the texted code signs the customer in, once, and never shows up in a trace (P-F8, T3-2)", async () => {
  const { url, db, events } = await serve("vulnerable", vulnerable, stubProvider("sent").provider);
  assert.equal((await askJson(url, '{"customer":"erik.lund"}')).status, 202);
  const code = db.sends[0]!.code;
  const wrong = code === "000000" ? "000001" : "000000";
  // A wrong code: refused, counted, untraced.
  const w = await signIn(url, "erik.lund", wrong);
  assert.equal(w.status, 200);
  assert.match(await w.text(), /That code is wrong or has expired\. Ask for a new one\./);
  assert.equal(db.sends[0]!.attempts, 1);
  // The right one: signed in, landing on My invoices.
  const ok = await signIn(url, "erik.lund", code);
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get("location"), "invoices");
  // Used: it doesn't work twice.
  const again = await signIn(url, "erik.lund", code);
  assert.equal(again.status, 200);
  // A code-shaped secret with spaces round it is still only a code.
  assert.equal((await signIn(url, "erik.lund", ` ${code} `)).status, 200);
  // A dead code (over ten minutes old): refused, not counted.
  assert.equal((await askJson(url, '{"customer":"erik.lund"}')).status, 202);
  const old = db.sends.at(-1)!;
  old.sent_at -= 11 * 60_000;
  assert.equal((await signIn(url, "erik.lund", old.code)).status, 200);
  assert.equal(old.attempts, 0, "a dead code is not tried");
  // No password check ever saw a code-shaped secret, and no trace holds any code.
  assert.ok(!db.calls.some((c) => c.sql === CHECK_SQL), "a six-digit secret never reaches the password check");
  const traced = details(events);
  for (const s of db.sends) assert.ok(!traced.includes(s.code), `the code ${s.code} is not in a trace`);
  assert.ok(!traced.includes(wrong), "the wrong code is not in a trace");
  assert.match(traced, /sms: customer=erik\.lund → sent/);
  assert.match(traced, /new session for erik\.lund/);
  // A password that is not code-shaped still takes the ordinary sign-in.
  assert.equal((await signIn(url, "erik.lund", "lingonberry-2021")).status, 200); // secret-scan:allow
  assert.ok(db.calls.some((c) => c.sql === CHECK_SQL), "the password check ran for a password");
});

test("failed code tries are capped at ten per customer until Reset, then even the right code is refused (P-F20)", async () => {
  assert.equal(FAILED_TRIES_CAP, 10);
  const { url, db } = await serve("vulnerable", vulnerable, stubProvider("sent").provider);
  let tries = 0;
  // Five wrong tries use up a code; ask for another and keep going.
  while (tries < FAILED_TRIES_CAP) {
    assert.equal((await askJson(url, '{"customer":"erik.lund"}')).status, 202);
    const code = db.sends.at(-1)!.code;
    for (let i = 0; i < 5 && tries < FAILED_TRIES_CAP; i++, tries++) {
      const guess = String((Number(code) + 1 + i) % 1_000_000).padStart(6, "0");
      assert.equal((await signIn(url, "erik.lund", guess)).status, 200);
    }
  }
  assert.equal(db.sends.reduce((n, s) => n + s.attempts, 0), FAILED_TRIES_CAP);
  assert.equal((await askJson(url, '{"customer":"erik.lund"}')).status, 202);
  const fresh = db.sends.at(-1)!;
  assert.equal((await signIn(url, "erik.lund", fresh.code)).status, 200, "the right code, after ten failures");
  assert.equal(fresh.attempts, 0, "not even tried");
  // Another customer's tries are their own.
  assert.equal((await askJson(url, '{"customer":"anna.berg"}')).status, 202);
  assert.equal((await signIn(url, "anna.berg", db.sends.at(-1)!.code)).status, 303);
});

test("the web form: Text me a code, then the code form posting to login", async () => {
  const stub = stubProvider("sent");
  const { url, db } = await serve("fixed", fixed, stub.provider);
  const form = await (await fetch(`${url}/login/code`)).text();
  assert.match(form, /<h1>Sign in with a text message<\/h1>/);
  assert.match(form, /name="customer"/);
  assert.match(form, />Text me a code<\/button>/);
  const r = await fetch(`${url}/login/code`, { method: "POST", body: new URLSearchParams({ customer: "erik.lund" }) });
  assert.equal(r.status, 200);
  const page = await r.text();
  assert.match(page, /we&#39;ve texted it a code/);
  assert.match(page, /<form method="post" action="[^"]*login"/);
  assert.match(page, /name="secret"/);
  assert.equal(db.sends.length, 1);
  // The code it texted signs Erik in on the form's own target.
  const signed = await signIn(url, "erik.lund", db.sends[0]!.code);
  assert.equal(signed.status, 303);
  // A name that is no customer name: the form again, with what to do, and nothing sent.
  const bad = await fetch(`${url}/login/code`, { method: "POST", body: new URLSearchParams({ customer: "Erik Lund" }) });
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /Enter your customer name\./);
  assert.equal(db.sends.length, 1);
});

test("Messaging costs: the provider's bill for this mode, numbers named from the phone table; admins only", async () => {
  const bill: Usage = { messages: 250, cost_ore: 22250, limit: 500, recipients: [{ to: "+46701740606", messages: 249 }, { to: "+46709999999", messages: 1 }] };
  const { url } = await serve("vulnerable", vulnerable, stubProvider("sent", bill).provider);
  const admin = await signInAs(url, "admin");
  const page = await (await fetch(`${url}/messaging`, { headers: { cookie: admin } })).text();
  assert.match(page, /<h1>Messaging costs<\/h1>/);
  assert.match(page, /Fjordtext SMS · this month/);
  assert.match(page, />250 messages · 222\.50 SEK</, "the summary is one text node");
  assert.match(page, /Erik Lund<\/td><td[^>]*>\+46701740606<\/td><td[^>]*>249<\/td><td[^>]*>221\.61 SEK</);
  assert.match(page, /Unknown number<\/td><td[^>]*>\+46709999999</);
  const anna = await signInAs(url, "anna.berg");
  const denied = await fetch(`${url}/messaging`, { headers: { cookie: anna } });
  assert.equal(denied.status, 403);
  assert.match(await denied.text(), /Messaging costs are for Nordvik&#39;s back office\./);
  const out = await fetch(`${url}/messaging`, { redirect: "manual" });
  assert.equal(out.status, 303);
  // The back office's header links it (the same bar the back office's home page has).
  assert.match(page, /<nav aria-label="Back office"><a href="\/v\/sms-cost-amplification\/vulnerable\/messaging">Messaging costs<\/a><\/nav>/);
});

test("Messaging costs with the provider down: it says so, never a 500", async () => {
  const { url } = await serve("fixed", fixed, stubProvider("down", null).provider);
  const r = await fetch(`${url}/messaging`, { headers: { cookie: await signInAs(url, "admin") } });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /The SMS provider isn&#39;t answering right now\./);
});

/** A session for `name` (admin or anna.berg) through the ordinary password sign-in: its cookie pair. */
async function signInAs(url: string, name: string): Promise<string> {
  const r = await signIn(url, name, PASSWORDS.get(name)!);
  assert.equal(r.status, 303);
  return r.headers.getSetCookie()[0]!.split(";")[0]!;
}

test("the variant is registered in all three modes", () => {
  assert.deepEqual(Object.keys(VARIANTS[VARIANT] ?? {}).sort(), ["fixed", "naive", "vulnerable"]);
});
