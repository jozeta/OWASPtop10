// API4:2023 sms-cost-amplification: the portal's "text me a sign-in code" API, its plumbing (the same in every mode) and
// each mode's policy, against a stand-in database and a stub SMS provider. The texted code never shows up in a trace
// (P-F8, T3-2), failed code tries are capped at ten an hour (CR-4), Naive's trust proxy stays inside its own sub-app
// (T3-1), no pooled connection waits on the provider (I1), a name with a number and one without get the same answers
// (M1), a full send queue is a 503 before any 202 (CR-2), the policy counts the client value that is stored (CR-5), and
// Messaging costs bills from the portal's own receipts (CR-1).
import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import express from "express";
import type pg from "pg";
import { CHECK_SQL } from "../../targets/portal/src/account.ts";
import type { TraceEvent } from "../../packages/trace/src/types.ts";
import type { Mode } from "../../packages/trace/src/types.ts";
import { sekOre } from "../../targets/portal/src/variants/sms-cost-amplification/provider.ts";
import type { SmsProvider } from "../../targets/portal/src/variants/sms-cost-amplification/provider.ts";
import {
  ASK_SQL,
  BILL_SQL,
  CODE_STATE_SQL,
  COUNT_ASKS_SQL,
  COUNT_CLIENT_SQL,
  COUNT_CUSTOMER_SQL,
  COUNT_TODAY_SQL,
  FAILED_TRIES_CAP,
  FAILED_TRIES_MINUTES,
  LOCK_SQL,
  MAX_ASKS,
  RESERVE_SQL,
  SMS_TEXT,
  TRY_SQL,
  DROP_SQL,
  SENDS_IN_FLIGHT,
  SENDS_WAITING,
  TEXTED_SQL,
  sendQueue,
  USE_SQL,
  parseSmsRequest,
  smsRouter,
} from "../../targets/portal/src/variants/sms-cost-amplification/sms.ts";
import type { SentLog, SmsAsk, SmsPolicy } from "../../targets/portal/src/variants/sms-cost-amplification/sms.ts";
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
    byCustomer: async (customer, minutes) => (asked.push(`customer ${customer} ${minutes}`), counts.customer ?? 0),
    today: async () => (asked.push("today"), counts.today ?? 0),
  };
  return { sent, asked };
}
const ask = (client: string, customer = "erik.lund"): SmsAsk => ({ customer, client });

test("vulnerable: every request may text", async () => {
  for (const counts of [{}, { client: 1000, customer: 1000, today: 1000 }]) assert.equal(await vulnerable.mayText(ask("10.68.0.20"), log(counts).sent), true);
  assert.equal(vulnerable.configure, undefined);
});

test("naive: five a minute by the request's client, never by the customer", async () => {
  const four = log({ client: 4, customer: 1000, today: 1000 });
  assert.equal(await naive.mayText(ask("10.0.0.7"), four.sent), true);
  assert.deepEqual(four.asked, ["client 10.0.0.7 1"]);
  const five = log({ client: 5 });
  assert.equal(await naive.mayText(ask("10.0.0.7"), five.sent), false);
  assert.deepEqual(five.asked, ["client 10.0.0.7 1"]);
});

test("naive's configure turns on trust proxy on the app it is given; fixed has no configure", () => {
  const app = express();
  assert.equal(app.get("trust proxy"), false);
  naive.configure!(app);
  assert.equal(app.get("trust proxy"), true);
  assert.equal(fixed.configure, undefined);
});

test("fixed: three a name and ten a client in fifteen minutes, and twenty a day (CR-3)", async () => {
  const cases: Array<[{ customer: number; client: number; today: number }, boolean]> = [
    [{ customer: 2, client: 9, today: 19 }, true],
    [{ customer: 3, client: 0, today: 0 }, false],
    [{ customer: 0, client: 10, today: 0 }, false],
    [{ customer: 0, client: 0, today: 20 }, false],
    [{ customer: 0, client: 0, today: 0 }, true],
  ];
  for (const name of ["erik.lund", "nobody"]) {
    for (const [counts, may] of cases) {
      const l = log(counts);
      assert.equal(await fixed.mayText(ask("10.0.0.7", name), l.sent), may, `${name} ${JSON.stringify(counts)}`);
      if (may) assert.deepEqual(l.asked, [`customer ${name} 15`, "client 10.0.0.7 15", "today"], "per name, per client over 15 minutes, and today");
    }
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
  /** The tries at this code (a mirror of its sms_tries rows, for the tests' convenience). */
  attempts: number;
  sent_at: number;
  texted_at: number | null;
  dropped: boolean;
  used_at: number | null;
}
/** A try at a code (sms_tries: one row per try, never deleted). */
interface Try {
  scope: string;
  customer_id: number;
  send_id: number;
  ok: boolean;
  at: number;
}
interface Ask {
  scope: string;
  name: string;
  client: string;
  at: number;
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
  const asks: Ask[] = [];
  const tries: Try[] = [];
  /** When set, the bill's statement fails (the database is down). */
  const broken = { bill: false };
  /** When set, the scope's lock is held until this promise settles. */
  const gate: { lock?: Promise<void> } = {};
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  /** Connections handed out and not yet released (I1). */
  const pool = { open: 0, most: 0 };
  let nextId = 1;
  const of = (scope: unknown, id: unknown) => sends.filter((s) => s.scope === scope && s.customer_id === id);
  const within = (a: Ask, minutes: unknown) => a.at > Date.now() - Number(minutes) * 60_000;
  const answer = (sql: string, params: unknown[]): unknown[] => {
    calls.push({ sql, params });
    const [scope] = params;
    switch (sql) {
      case "BEGIN":
      case "COMMIT":
      case "ROLLBACK":
      case LOCK_SQL:
        return [];
      case COUNT_ASKS_SQL:
        return [{ n: asks.filter((a) => a.scope === scope).length }];
      case COUNT_CLIENT_SQL:
        return [{ n: asks.filter((a) => a.scope === scope && a.client === params[1] && within(a, params[2])).length }];
      case COUNT_CUSTOMER_SQL:
        return [{ n: asks.filter((a) => a.scope === scope && a.name === params[1] && within(a, params[2])).length }];
      case COUNT_TODAY_SQL:
        return [{ n: asks.filter((a) => a.scope === scope).length }];
      case ASK_SQL:
        asks.push({ scope: String(scope), name: String(params[1]), client: String(params[2]), at: Date.now() });
        return [];
      case RESERVE_SQL: {
        const c = CUSTOMERS.find((x) => x.username === params[1]);
        if (!c || !PHONES.has(c.id)) return [];
        const id = nextId++;
        sends.push({ id, scope: String(scope), customer_id: c.id, client: String(params[2]), code: String(params[3]), attempts: 0, sent_at: Date.now(), texted_at: null, dropped: false, used_at: null });
        return [{ id, phone: PHONES.get(c.id) }];
      }
      case TEXTED_SQL: {
        const s = sends.find((x) => x.id === params[0] && x.texted_at === null && !x.dropped);
        if (s) s.texted_at = Date.now();
        return [];
      }
      case DROP_SQL: {
        const s = sends.find((x) => x.id === params[0] && x.texted_at === null);
        if (s) s.dropped = true;
        return [];
      }
      case CODE_STATE_SQL: {
        const c = CUSTOMERS.find((x) => x.username === params[1]);
        if (!c) return [];
        const mine = of(scope, c.id);
        // Only a texted code can be tried; the failed count is over every row.
        const newest = mine.filter((s) => s.texted_at !== null && !s.dropped).at(-1);
        const failed = tries.filter((t) => t.scope === scope && t.customer_id === c.id && !t.ok && t.at > Date.now() - 60 * 60_000).length;
        return [
          {
            customer_id: c.id,
            username: c.username,
            role: c.role,
            email: c.email,
            failed,
            id: newest?.id ?? null,
            code: newest?.code ?? null,
            attempts: newest ? tries.filter((t) => t.send_id === newest.id).length : null,
            live: newest ? newest.used_at === null && newest.texted_at! > Date.now() - 10 * 60_000 : null,
          },
        ];
      }
      case TRY_SQL:
        tries.push({ scope: String(scope), customer_id: Number(params[1]), send_id: Number(params[2]), ok: params[3] === true, at: Date.now() });
        sends.find((s) => s.id === params[2])!.attempts++;
        return [];
      case USE_SQL: {
        const s = sends.find((x) => x.id === params[0] && x.used_at === null);
        if (s) s.used_at = Date.now();
        return s ? [{ id: s.id }] : [];
      }
      case BILL_SQL: {
        if (broken.bill) throw new Error("the database is down");
        // This month's texted codes (the receipts), per customer and number, most first.
        const month = new Date();
        const start = Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1);
        const per = new Map<number, number>();
        for (const s of sends) if (s.scope === scope && s.texted_at !== null && s.texted_at >= start) per.set(s.customer_id, (per.get(s.customer_id) ?? 0) + 1);
        return [...per]
          .map(([id, messages]) => ({ full_name: CUSTOMERS.find((c) => c.id === id)!.full_name, phone: PHONES.get(id)!, messages }))
          .sort((a, b) => b.messages - a.messages || (a.phone < b.phone ? -1 : 1));
      }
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
    if (sql === LOCK_SQL && gate.lock) await gate.lock;
    const rows = answer(sql, params);
    return { rows, rowCount: rows.length };
  };
  const connect = async () => {
    pool.open++;
    pool.most = Math.max(pool.most, pool.open);
    let released = false;
    return {
      query,
      release() {
        if (!released) pool.open--;
        released = true;
      },
    };
  };
  const db = { query, connect } as unknown as pg.Pool;
  /** The statements run for each request, in order (without their parameters). */
  const statements = () => calls.map((c) => c.sql);
  return { db, sends, asks, tries, calls, pool, statements, broken, gate };
}

/**
 * A provider that answers `answer` to every send and records the texts it was given; `gate` holds every send until it
 * is opened. `idle()` waits for the sends already started.
 */
function stubProvider(first: "sent" | "refused" | "down" = "sent", gate?: Promise<void>, delayMs = 0) {
  const texts: string[] = [];
  const pending: Array<Promise<unknown>> = [];
  let started = 0;
  let answer = first;
  const provider: SmsProvider = {
    send: (_mode, to, text) => {
      started++;
      const now = answer;
      const p = (async () => {
        if (gate) await gate;
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
        if (now === "sent") texts.push(`${to} ${text}`);
        return now;
      })();
      pending.push(p);
      return p;
    },
  };
  // The send starts once the answer has left: give it a moment to start, then wait for every one that did.
  const idle = async () => {
    await new Promise((r) => setTimeout(r, 20));
    await Promise.all(pending);
    await new Promise((r) => setTimeout(r, 5));
  };
  /** What the provider answers to the sends from now on. */
  const set = (a: "sent" | "refused" | "down") => {
    answer = a;
  };
  return { provider, texts, idle, set, started: () => started };
}

const servers: Array<{ close(): void }> = [];
after(() => {
  for (const s of servers) s.close();
});

async function serve(mode: Mode, policy: SmsPolicy, provider: SmsProvider, db = fakeDb()) {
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

/** Every trace event's detail, as the presenter's strip (and anyone reading the stream) would get it. */
const details = (events: TraceEvent[]) => events.map((e) => e.detail).join("\n");

test("a text sent: 202 with the neutral body, a code reserved for the customer's own number, then texted", async () => {
  const stub = stubProvider("sent");
  const { url, db, events } = await serve("vulnerable", vulnerable, stub.provider);
  const r = await askJson(url, '{"customer":"erik.lund"}');
  assert.equal(r.status, 202);
  assert.deepEqual(await r.json(), { status: SMS_TEXT.sent });
  assert.equal(SMS_TEXT.sent, "If the account has a phone number on file, we've texted it a code.");
  await stub.idle();
  assert.equal(db.sends.length, 1);
  const code = db.sends[0]!.code;
  assert.match(code, /^\d{6}$/);
  assert.deepEqual(stub.texts, [`+46701740606 Your Nordvik sign-in code is ${code}. It expires in 10 minutes.`]);
  assert.equal(db.sends[0]!.client, "127.0.0.1");
  // An unknown name, and admin (no number): the same answer, recorded as asked, nothing sent.
  for (const name of ["nobody", "admin"]) {
    const u = await askJson(url, JSON.stringify({ customer: name }));
    assert.equal(u.status, 202);
    assert.deepEqual(await u.json(), { status: SMS_TEXT.sent });
  }
  await stub.idle();
  assert.equal(stub.texts.length, 1);
  assert.equal(db.sends.length, 1);
  assert.deepEqual(db.asks.map((a) => a.name), ["erik.lund", "nobody", "admin"]);
  assert.match(details(events), /sms: customer=erik\.lund → sent\nsms: customer=nobody → no number\nsms: customer=admin → no number/);
});

test("I1: the provider is called with no pooled connection held; a request in the meantime is answered", async () => {
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  const stub = stubProvider("sent", gate);
  const shared = fakeDb();
  const { url, db } = await serve("vulnerable", vulnerable, stub.provider, shared);
  // The provider hangs; the answer has gone out anyway, and the connection is back in the pool.
  const r = await askJson(url, '{"customer":"erik.lund"}');
  assert.equal(r.status, 202);
  await new Promise((res) => setTimeout(res, 20));
  assert.equal(stub.started(), 1, "the send has started");
  assert.equal(stub.texts.length, 0, "and is still waiting on the provider");
  assert.equal(db.pool.open, 0, "no connection is held while the provider waits");
  // Another mode on the same database, and another request here: both answered while the first send still hangs.
  const other = await serve("fixed", fixed, stubProvider("sent").provider, shared);
  assert.equal((await askJson(other.url, '{"customer":"anna.berg"}')).status, 202);
  assert.equal((await askJson(url, '{"customer":"anna.berg"}')).status, 202);
  assert.equal(db.pool.open, 0);
  assert.equal(db.pool.most, 1, "never more than the one connection a request takes under the lock");
  open();
  await stub.idle();
  assert.equal(stub.texts.length, 2);
});

test("the provider down or refusing: the same 202, and the code is dropped (kept, never triable), so it signs nobody in", async () => {
  for (const answer of ["down", "refused"] as const) {
    const stub = stubProvider(answer);
    const { url, db, events } = await serve("fixed", fixed, stub.provider);
    const r = await askJson(url, '{"customer":"erik.lund"}');
    assert.equal(r.status, 202);
    assert.deepEqual(await r.json(), { status: SMS_TEXT.sent });
    const code = db.sends[0]!.code;
    await stub.idle();
    assert.equal(db.sends.length, 1, `${answer}: the row stays`);
    assert.deepEqual([db.sends[0]!.dropped, db.sends[0]!.texted_at], [true, null]);
    assert.ok(db.calls.some((c) => c.sql === DROP_SQL));
    assert.equal(db.pool.open, 0);
    // CR-5: the note names the real reason.
    assert.match(details(events), answer === "down" ? /sms: customer=erik\.lund → provider down/ : /sms: customer=erik\.lund → refused by the provider/);
    assert.equal((await signIn(url, "erik.lund", code)).status, 200, "the unsent code is refused");
    assert.equal(db.sends[0]!.attempts, 0, "and not even tried");
  }
});

test("N1: a code can't be tried before its text has gone out; once texted it can", async () => {
  let open!: () => void;
  const stub = stubProvider("sent", new Promise<void>((r) => (open = r)));
  const { url, db } = await serve("vulnerable", vulnerable, stub.provider);
  assert.equal((await askJson(url, '{"customer":"erik.lund"}')).status, 202);
  await new Promise((r) => setTimeout(r, 20));
  const row = db.sends[0]!;
  assert.equal(row.texted_at, null, "reserved, not texted yet");
  // The right code, during the send: refused, and no try is spent on it (there is no code to try).
  const early = await signIn(url, "erik.lund", row.code);
  assert.equal(early.status, 200);
  assert.match(await early.text(), /That code is wrong or has expired/);
  assert.equal(row.attempts, 0);
  open();
  await stub.idle();
  assert.notEqual(row.texted_at, null);
  assert.equal((await signIn(url, "erik.lund", row.code)).status, 303, "texted: now it signs Erik in");
});

test("N1: a failed send erases no try; the cap of ten holds across texted and failed codes, and the 11th is refused", async () => {
  const stub = stubProvider("sent");
  const { url, db } = await serve("vulnerable", vulnerable, stub.provider);
  const wrongFor = (code: string, i: number) => String((Number(code) + 1 + i) % 1_000_000).padStart(6, "0");
  const failed = () => db.tries.filter((t) => !t.ok).length;
  const askOk = async () => {
    stub.set("sent");
    assert.equal((await askJson(url, '{"customer":"erik.lund"}')).status, 202);
    await stub.idle();
    return db.sends.at(-1)!;
  };
  const askFailing = async () => {
    stub.set("refused");
    assert.equal((await askJson(url, '{"customer":"erik.lund"}')).status, 202);
    await stub.idle();
    return db.sends.at(-1)!;
  };
  // Three wrong tries on a texted code, then a failed send: the three are still counted.
  const a = await askOk();
  for (let i = 0; i < 3; i++) assert.equal((await signIn(url, "erik.lund", wrongFor(a.code, i))).status, 200);
  const x = await askFailing();
  assert.equal(failed(), 3, "the failed send erased nothing");
  // A try at the dropped code is refused and counts nothing (it was never triable).
  assert.equal((await signIn(url, "erik.lund", x.code)).status, 200);
  assert.equal(x.attempts, 0);
  // Two more wrong on the first code (five: used up), a new texted code, five wrong, another failed send: ten.
  for (let i = 3; i < 5; i++) assert.equal((await signIn(url, "erik.lund", wrongFor(a.code, i))).status, 200);
  const b = await askOk();
  for (let i = 0; i < 5; i++) assert.equal((await signIn(url, "erik.lund", wrongFor(b.code, i))).status, 200);
  await askFailing();
  assert.equal(failed(), 10);
  // The 11th try, the right code of a freshly texted one: refused, and not counted.
  const c = await askOk();
  assert.equal((await signIn(url, "erik.lund", c.code)).status, 200, "refused at the 11th");
  assert.equal(c.attempts, 0);
  assert.equal(db.sends.length, 5, "no row was ever deleted");
});

test("N2, CR-2: the queue holds a place for every text; with every place taken, a request is a 503 before any 202, for every name", async () => {
  assert.deepEqual([SENDS_IN_FLIGHT, SENDS_WAITING], [8, 64]);
  // The queue on its own: three places (two in flight, one waiting); the fourth take finds none.
  const q = sendQueue(2, 1);
  const gates: Array<() => void> = [];
  const hold = () => new Promise<void>((r) => gates.push(r));
  const places = [q.take(), q.take(), q.take()];
  assert.ok(places.every((p) => p !== null));
  assert.equal(q.take(), null, "every place is taken");
  const done = places.map((p) => p!.send(hold));
  assert.deepEqual([q.active, q.waiting], [2, 1]);
  gates.shift()!();
  await done[0];
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual([q.active, q.waiting], [2, 0], "the waiting one started");
  const fourth = q.take();
  assert.ok(fourth, "a finished text gives its place back");
  fourth.release();
  fourth.release();
  assert.ok(q.take(), "a released place is free again (once)");
  assert.equal(q.take(), null);
  for (const g of gates.splice(0)) g();
  await Promise.all(done);
  // Through the router, one in flight and one waiting, with the provider held.
  let open!: () => void;
  const stub = stubProvider("sent", new Promise<void>((r) => (open = r)));
  const db = fakeDb();
  const events: TraceEvent[] = [];
  const router = smsRouter({ db: db.db, trace: (e) => void events.push({ ...e, service: "portal", at: 0 }), variant: VARIANT, mode: "vulnerable" }, vulnerable, stub.provider, sendQueue(1, 1));
  const app = express();
  app.use(`/v/${VARIANT}/vulnerable`, router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  servers.push(server);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v/${VARIANT}/vulnerable`;
  // A name with no number takes a place only while it is answered: it never fills the queue.
  for (let i = 0; i < 5; i++) assert.equal((await askJson(url, '{"customer":"nobody"}')).status, 202);
  for (const name of ["erik.lund", "anna.berg"]) {
    assert.equal((await askJson(url, JSON.stringify({ customer: name }))).status, 202);
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(stub.started(), 1, "one send at a time");
  // Both places are taken: the same 503 for a customer, a made-up name and admin, and nothing recorded or reserved.
  const full: Array<[number, unknown]> = [];
  for (const name of ["erik.lund", "nobody", "admin"]) {
    const r = await askJson(url, JSON.stringify({ customer: name }));
    full.push([r.status, await r.json()]);
  }
  assert.deepEqual(full, Array(3).fill([503, { error: SMS_TEXT.down }]));
  assert.equal(db.asks.length, 7);
  assert.equal(db.sends.length, 2);
  assert.match(details(events), /sms: customer=erik\.lund → send queue full\nsms: customer=nobody → send queue full\nsms: customer=admin → send queue full/);
  assert.deepEqual(db.sends.map((s) => s.dropped), [false, false], "no text was dropped: none was accepted");
  open();
  await stub.idle();
  await stub.idle();
  assert.equal(stub.texts.length, 2);
  assert.equal((await askJson(url, '{"customer":"erik.lund"}')).status, 202, "places free again");
});

test("CR-2: a request whose client left while it waited for the lock still gives its send place back", async () => {
  let open!: () => void;
  const db = fakeDb();
  db.gate.lock = new Promise<void>((r) => (open = r));
  const stub = stubProvider("sent");
  const router = smsRouter({ db: db.db, trace: () => {}, variant: VARIANT, mode: "vulnerable" }, vulnerable, stub.provider, sendQueue(1, 0));
  const app = express();
  app.use(`/v/${VARIANT}/vulnerable`, router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  servers.push(server);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v/${VARIANT}/vulnerable`;
  const abort = new AbortController();
  const cancelled = fetch(`${url}/api/sign-in/sms`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"customer":"erik.lund"}', signal: abort.signal }).catch(() => {});
  // The request holds the queue's only place and waits for the lock; the client goes away meanwhile.
  await new Promise((r) => setTimeout(r, 50));
  abort.abort();
  await cancelled;
  await new Promise((r) => setTimeout(r, 50));
  open();
  await stub.idle();
  assert.equal(db.sends.length, 1, "the request was recorded and its code reserved");
  assert.equal(stub.texts.length, 1, "the text went out as for any accepted request");
  assert.equal((await askJson(url, '{"customer":"erik.lund"}')).status, 202, "the place came back: not a 503");
});

test("CR-2: the Demo's loop, one request after another, never outruns the queue", async () => {
  // The Demo's loop starts a new curl process for every request, one after another: a few milliseconds each (a 250-run
  // takes seconds on the stack). Here 2 ms between requests against a provider that takes 10 ms a text, slower than
  // Fjordtext on the stand-in: eight in flight drain 0.8 texts a millisecond, the loop brings fewer than 0.5.
  const stub = stubProvider("sent", undefined, 10);
  const { url, db } = await serve("vulnerable", vulnerable, stub.provider);
  const statuses = new Map<number, number>();
  for (let i = 0; i < 250; i++) {
    const r = await askJson(url, '{"customer":"erik.lund"}');
    statuses.set(r.status, (statuses.get(r.status) ?? 0) + 1);
    await new Promise((res) => setTimeout(res, 2));
  }
  assert.deepEqual([...statuses], [[202, 250]]);
  await stub.idle();
  await stub.idle();
  assert.equal(stub.texts.length, 250);
  assert.equal(db.sends.filter((s) => s.texted_at !== null).length, 250);
});

test("a policy that says no: 429, nothing sent, nothing recorded", async () => {
  const stub = stubProvider("sent");
  const { url, db } = await serve("fixed", { mayText: async () => false }, stub.provider);
  const r = await askJson(url, '{"customer":"erik.lund"}');
  assert.equal(r.status, 429);
  assert.deepEqual(await r.json(), { error: "Too many codes requested. Try again later." });
  await stub.idle();
  assert.equal(stub.texts.length, 0);
  assert.equal(db.sends.length, 0);
  assert.equal(db.asks.length, 0);
});

test("past the lab's bound on recorded requests: 503 for every name, nothing recorded", async () => {
  assert.equal(MAX_ASKS, 5000);
  const db = fakeDb();
  for (let i = 0; i < MAX_ASKS; i++) db.asks.push({ scope: `${VARIANT}/vulnerable`, name: "x", client: "y", at: Date.now() });
  const { url } = await serve("vulnerable", vulnerable, stubProvider("sent").provider, db);
  for (const name of ["erik.lund", "nobody"]) {
    const r = await askJson(url, JSON.stringify({ customer: name }));
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { error: "We couldn't send a code right now. Try again later." });
  }
  assert.equal(db.asks.length, MAX_ASKS);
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
    await stub.idle();
    assert.equal(stub.texts.length, 0, mode);
    assert.equal(db.sends.length, 0, mode);
    assert.equal(db.asks.length, 0, mode);
  }
});

test("naive: X-Forwarded-For is the client inside the API only; a parent route after it sees the socket (T3-1, F10)", async () => {
  const { url, db } = await serve("naive", naive, stubProvider("sent").provider);
  for (let i = 1; i <= 6; i++) assert.equal((await askJson(url, '{"customer":"erik.lund"}', { "x-forwarded-for": `10.0.0.${i}` })).status, 202);
  assert.deepEqual(db.sends.map((s) => s.client), ["10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4", "10.0.0.5", "10.0.0.6"]);
  const long = "1".repeat(100);
  assert.equal((await askJson(url, '{"customer":"erik.lund"}', { "x-forwarded-for": long })).status, 202);
  assert.equal(db.sends.at(-1)!.client, "1".repeat(64), "cut to 64 characters");
  assert.equal(db.asks.at(-1)!.client, "1".repeat(64));
  // Without the header, five a minute from the socket's address, whatever the names.
  const plain: number[] = [];
  for (const name of ["anna.berg", "nobody", "anna.berg", "nobody", "anna.berg", "nobody"]) plain.push((await askJson(url, JSON.stringify({ customer: name }))).status);
  assert.deepEqual(plain, [202, 202, 202, 202, 202, 429]);
  const after = await fetch(`${url}/__ip`, { headers: { "x-forwarded-for": "10.0.0.99" } });
  assert.equal(await after.text(), "127.0.0.1");
});

test("CR-5: the policy is given the very client value that is recorded, computed once", async () => {
  const seen: SmsAsk[] = [];
  const spy: SmsPolicy = {
    configure: naive.configure!,
    mayText: async (a, sent) => (seen.push(a), naive.mayText(a, sent)),
  };
  const { url, db } = await serve("naive", spy, stubProvider("sent").provider);
  for (const xff of ["9".repeat(100), "10.0.0.1", undefined]) assert.equal((await askJson(url, '{"customer":"erik.lund"}', xff ? { "x-forwarded-for": xff } : {})).status, 202);
  assert.deepEqual(seen.map((a) => a.client), ["9".repeat(64), "10.0.0.1", "127.0.0.1"]);
  assert.deepEqual(db.asks.map((a) => a.client), ["9".repeat(64), "10.0.0.1", "127.0.0.1"]);
  assert.deepEqual(db.sends.map((s) => s.client), ["9".repeat(64), "10.0.0.1", "127.0.0.1"]);
  // A 100-character header counts as its stored 64: five of them and the sixth is limited.
  for (let i = 0; i < 4; i++) assert.equal((await askJson(url, '{"customer":"nobody"}', { "x-forwarded-for": "9".repeat(64) + String(i) })).status, 202);
  assert.equal((await askJson(url, '{"customer":"nobody"}', { "x-forwarded-for": "9".repeat(70) })).status, 429);
});

test("vulnerable and fixed ignore X-Forwarded-For", async () => {
  for (const [mode, policy] of [["vulnerable", vulnerable], ["fixed", fixed]] as const) {
    const { url, db } = await serve(mode, policy, stubProvider("sent").provider);
    assert.equal((await askJson(url, '{"customer":"erik.lund"}', { "x-forwarded-for": "10.0.0.7" })).status, 202);
    assert.equal(db.sends[0]!.client, "127.0.0.1", mode);
  }
});

test("CR-3, fixed: ten a client in fifteen minutes, from the socket's address, over every name; the header changes nothing", async () => {
  const { url, db } = await serve("fixed", fixed, stubProvider("sent").provider);
  const names = ["erik.lund", "anna.berg", "nobody", "someone.else"];
  const statuses: number[] = [];
  for (let i = 0; i < 12; i++) statuses.push((await askJson(url, JSON.stringify({ customer: names[i % 4] }), { "x-forwarded-for": `10.0.0.${i}` })).status);
  assert.deepEqual(statuses, [...Array(10).fill(202), 429, 429]);
  assert.ok(db.asks.every((a) => a.client === "127.0.0.1"), "counted by the socket's address");
  // A known name and a made-up one, both under their own three: the same 429 at the client's cap.
  const known = await askJson(url, '{"customer":"anna.berg"}');
  const unknown = await askJson(url, '{"customer":"never.asked"}');
  assert.deepEqual([known.status, await known.json()], [429, { error: SMS_TEXT.limited }]);
  assert.deepEqual([unknown.status, await unknown.json()], [429, { error: SMS_TEXT.limited }]);
});

test("fixed: three for one name, then 429; another customer still gets theirs", async () => {
  const { url } = await serve("fixed", fixed, stubProvider("sent").provider);
  const statuses: number[] = [];
  for (let i = 0; i < 5; i++) statuses.push((await askJson(url, '{"customer":"erik.lund"}', { "x-forwarded-for": `10.0.0.${i}` })).status);
  assert.deepEqual(statuses, [202, 202, 202, 429, 429]);
  assert.equal((await askJson(url, '{"customer":"anna.berg"}')).status, 202);
});

test("M1, fixed: a name with a number and one without get the same statuses, bodies and statements through the limit", async () => {
  /** Five requests for `name` on a fresh Fixed: each answer, and the statements each one ran. */
  const run = async (name: string) => {
    const stub = stubProvider("sent");
    const { url, db } = await serve("fixed", fixed, stub.provider);
    const answers: Array<[number, unknown]> = [];
    const statements: string[][] = [];
    for (let i = 0; i < 5; i++) {
      const before = db.calls.length;
      const r = await askJson(url, JSON.stringify({ customer: name }));
      answers.push([r.status, await r.json()]);
      // The request's own statements: the background send's (after the answer) are not part of answering.
      statements.push(db.calls.slice(before).map((c) => c.sql).filter((sql) => sql !== TEXTED_SQL && sql !== DROP_SQL));
    }
    await stub.idle();
    return { answers, statements, texts: stub.texts.length };
  };
  const known = await run("erik.lund");
  const unknown = await run("nobody");
  assert.deepEqual(unknown.answers, known.answers);
  assert.deepEqual(known.answers.map(([s]) => s), [202, 202, 202, 429, 429]);
  // The same statements, in the same order (the reservation is one statement that adds no row for an unknown name).
  assert.deepEqual(unknown.statements, known.statements);
  assert.equal(known.texts, 3);
  assert.equal(unknown.texts, 0);
});

test("the answer never waits on the provider, so its timing is the same for every name", async () => {
  // The provider never answers; every request is still answered at once.
  const stub = stubProvider("sent", new Promise<void>(() => {}));
  for (const [mode, policy] of [["vulnerable", vulnerable], ["naive", naive], ["fixed", fixed]] as const) {
    const { url } = await serve(mode, policy, stub.provider);
    for (const name of ["erik.lund", "nobody"]) {
      const t0 = performance.now();
      const r = await askJson(url, JSON.stringify({ customer: name }));
      assert.equal(r.status, 202, `${mode} ${name}`);
      assert.ok(performance.now() - t0 < 500, `${mode} ${name}: answered without the provider`);
    }
  }
});

test("the texted code signs the customer in, once, and never shows up in a trace (P-F8, T3-2)", async () => {
  const stub = stubProvider("sent");
  const { url, db, events } = await serve("vulnerable", vulnerable, stub.provider);
  assert.equal((await askJson(url, '{"customer":"erik.lund"}')).status, 202);
  await stub.idle();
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
  await stub.idle();
  const old = db.sends.at(-1)!;
  old.texted_at! -= 11 * 60_000;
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

test("CR-4: failed code tries are capped at ten an hour per customer, then even the right code is refused until they age", async () => {
  assert.deepEqual([FAILED_TRIES_CAP, FAILED_TRIES_MINUTES], [10, 60]);
  const stub = stubProvider("sent");
  const { url, db } = await serve("vulnerable", vulnerable, stub.provider);
  let tries = 0;
  // Five wrong tries use up a code; ask for another and keep going.
  while (tries < FAILED_TRIES_CAP) {
    assert.equal((await askJson(url, '{"customer":"erik.lund"}')).status, 202);
    await stub.idle();
    const code = db.sends.at(-1)!.code;
    for (let i = 0; i < 5 && tries < FAILED_TRIES_CAP; i++, tries++) {
      const guess = String((Number(code) + 1 + i) % 1_000_000).padStart(6, "0");
      assert.equal((await signIn(url, "erik.lund", guess)).status, 200);
    }
  }
  assert.equal(db.tries.length, FAILED_TRIES_CAP);
  assert.equal((await askJson(url, '{"customer":"erik.lund"}')).status, 202);
  await stub.idle();
  const fresh = db.sends.at(-1)!;
  assert.equal((await signIn(url, "erik.lund", fresh.code)).status, 200, "the right code, after ten failures");
  assert.equal(fresh.attempts, 0, "not even tried");
  // Another customer's tries are their own.
  assert.equal((await askJson(url, '{"customer":"anna.berg"}')).status, 202);
  await stub.idle();
  assert.equal((await signIn(url, "anna.berg", db.sends.at(-1)!.code)).status, 303);
  // An hour later the ten have aged out: the right code works, and every try is still on record.
  for (const t of db.tries) t.at -= 61 * 60_000;
  assert.equal((await signIn(url, "erik.lund", fresh.code)).status, 303, "the cap is per hour, not until Reset");
  assert.equal(db.tries.length, FAILED_TRIES_CAP + 2, "no try was ever deleted");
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
  await stub.idle();
  assert.equal(db.sends.length, 1);
  assert.equal(stub.texts.length, 1);
  // The code it texted signs Erik in on the form's own target.
  const signed = await signIn(url, "erik.lund", db.sends[0]!.code);
  assert.equal(signed.status, 303);
  // A name that is no customer name: the form again, with what to do, and nothing sent.
  const bad = await fetch(`${url}/login/code`, { method: "POST", body: new URLSearchParams({ customer: "Erik Lund" }) });
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /Enter your customer name\./);
  assert.equal(db.sends.length, 1);
});

test("Messaging costs: this month's texts from the portal's own receipts, per customer; admins only (CR-1)", async () => {
  const stub = stubProvider("sent");
  const { url, db } = await serve("vulnerable", vulnerable, stub.provider);
  const admin = await signInAs(url, "admin");
  const empty = await (await fetch(`${url}/messaging`, { headers: { cookie: admin } })).text();
  assert.match(empty, />0 messages · 0\.00 SEK</);
  assert.match(empty, /No messages this month\./);
  // 249 texted to Erik and one to Anna; one reserved and never texted, one dropped, one texted last month and one in
  // another mode: none of those four is billed.
  const now = Date.now();
  const row = (over: Partial<Send>): Send => ({ id: db.sends.length + 1, scope: `${VARIANT}/vulnerable`, customer_id: 2, client: "x", code: "000000", attempts: 0, sent_at: now, texted_at: now, dropped: false, used_at: null, ...over });
  for (let i = 0; i < 249; i++) db.sends.push(row({}));
  db.sends.push(row({ customer_id: 3 }));
  db.sends.push(row({ texted_at: null }));
  db.sends.push(row({ texted_at: null, dropped: true }));
  db.sends.push(row({ texted_at: Date.UTC(2020, 0, 15) }));
  db.sends.push(row({ scope: `${VARIANT}/naive` }));
  const page = await (await fetch(`${url}/messaging`, { headers: { cookie: admin } })).text();
  assert.match(page, /<h1>Messaging costs<\/h1>/);
  assert.match(page, /Fjordtext SMS · sent this month/);
  assert.match(page, />250 messages · 222\.50 SEK</, "the summary is one text node");
  assert.match(page, /Erik Lund<\/td><td[^>]*>\+46701740606<\/td><td[^>]*>249<\/td><td[^>]*>221\.61 SEK</);
  assert.match(page, /Anna Berg<\/td><td[^>]*>\+46701740607<\/td><td[^>]*>1<\/td><td[^>]*>0\.89 SEK</);
  assert.ok(page.indexOf("Erik Lund") < page.indexOf("Anna Berg"), "most first");
  assert.equal(stub.started(), 0, "the bill asks the provider nothing");
  const anna = await signInAs(url, "anna.berg");
  const denied = await fetch(`${url}/messaging`, { headers: { cookie: anna } });
  assert.equal(denied.status, 403);
  assert.match(await denied.text(), /Messaging costs are for Nordvik&#39;s back office\./);
  const out = await fetch(`${url}/messaging`, { redirect: "manual" });
  assert.equal(out.status, 303);
  // The back office's header links it (the same bar the back office's home page has).
  assert.match(page, /<nav aria-label="Back office"><a href="\/v\/sms-cost-amplification\/vulnerable\/messaging">Messaging costs<\/a><\/nav>/);
});

test("Messaging costs with the provider down still bills what was texted; with its database down it says so, never a 500", async () => {
  const stub = stubProvider("sent");
  const { url, db } = await serve("fixed", fixed, stub.provider);
  assert.equal((await askJson(url, '{"customer":"erik.lund"}')).status, 202);
  await stub.idle();
  stub.set("down");
  assert.equal((await askJson(url, '{"customer":"erik.lund"}')).status, 202);
  await stub.idle();
  const cookie = await signInAs(url, "admin");
  assert.match(await (await fetch(`${url}/messaging`, { headers: { cookie } })).text(), />1 messages · 0\.89 SEK</, "only the text that went out");
  db.broken.bill = true;
  const r = await fetch(`${url}/messaging`, { headers: { cookie } });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Messaging costs can&#39;t be shown right now\. Try again in a moment\./);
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
