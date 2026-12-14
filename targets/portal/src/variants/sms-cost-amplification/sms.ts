// The pages of the sms-cost-amplification lesson (API4:2023): the portal texts a 6-digit sign-in code to a customer's
// phone through Fjordtext, a paid SMS provider that bills Nordvik 0.89 SEK a text.
//  - `POST api/sign-in/sms` (`{"customer": "<name>"}`, signed out) and the web form `login/code` ask for a code; it goes
//    to the number this mode's `sms_phones` holds for the customer, never one from the request. Every well-formed
//    request is recorded by the name it asked for (`sms_asks`), whether or not that name has a number, and the mode's
//    policy counts those records: so a name with a number and one without get the same answers, the same limits and
//    the same statements. The answer goes out before the text is sent (the provider call runs afterwards, holding no
//    database connection), so its timing says nothing about the name either;
//  - `POST login` takes the code as the secret (the customer's newest code of this mode, 10 minutes, 5 tries);
//  - `messaging` is the back office's Messaging costs: this month's texts for this mode, customer by customer, from
//    the portal's own receipts (a code's `texted_at`, set when Fjordtext answered "sent"; Ruling CR-1).
// Safe plumbing, the same in every mode. A mode decides only whether a request may have a code texted (`SmsPolicy`),
// and may configure the API's own Express app (`configure`: Naive's trust proxy stays inside it).
// The code is a secret: it is never traced or logged, the provider keeps no text, and the statements that carry it
// (the INSERT, the code's own row) are never traced (P-F8, T3-2). Failed code tries are capped at ten an hour per
// customer and mode (CR-4), whatever the mode.
import { randomInt, timingSafeEqual } from "node:crypto";
import express from "express";
import type { Express, NextFunction, Request, Response, Router } from "express";
import type pg from "pg";
import { afterResponse, createPortal, passwordSignIn, scopeOf } from "../../account.ts";
import type { PortalUser, SignIn } from "../../account.ts";
import { FIELD_SECRET, FIELD_USER, QUIET, html, officeBar, page, portal } from "../../views.ts";
import type { PortalDeps } from "../index.ts";
import { PRICE_ORE, sekOre, smsProvider } from "./provider.ts";
import type { SmsProvider } from "./provider.ts";

/**
 * How many requests for a code this mode has let through (each one recorded, whether or not the name has a number):
 * by the client address, by the customer name asked for, and today.
 */
export interface SentLog {
  byClient(client: string, minutes: number): Promise<number>;
  byCustomer(customer: string, minutes: number): Promise<number>;
  today(): Promise<number>;
}

/**
 * A request for a code, as the plumbing records it: `customer` is the name asked for (which may be no customer's),
 * `client` the request's address as the API's own Express app reads it (`req.ip`, so Naive's trust proxy makes it the
 * X-Forwarded-For header), cut to 64 characters. The policy counts the very value that is stored (CR-5).
 */
export interface SmsAsk {
  customer: string;
  client: string;
}

/** A mode's rule: may this request go through? `configure` sets up the API's own app. */
export interface SmsPolicy {
  configure?(api: Express): void;
  mayText(ask: SmsAsk, sent: SentLog): Promise<boolean>;
}

export const SMS_TEXT = {
  sent: "If the account has a phone number on file, we've texted it a code.",
  malformed: 'Send {"customer": "<your customer name>"} as JSON.',
  limited: "Too many codes requested. Try again later.",
  down: "We couldn't send a code right now. Try again later.",
  badCode: "That code is wrong or has expired. Ask for a new one.",
  noName: "Enter your customer name.",
  denied: "Messaging costs are for Nordvik's back office.",
  billDown: "Messaging costs can't be shown right now. Try again in a moment.",
} as const;

/** A code lives 10 minutes and takes 5 tries. */
export const CODE_MINUTES = 10;
export const CODE_TRIES = 5;
/** Failed tries per customer and mode, over all their codes, in the last hour: at ten, no code is accepted (CR-4). */
export const FAILED_TRIES_CAP = 10;
export const FAILED_TRIES_MINUTES = 60;
/** The longest client address recorded (Naive's comes from a header, F10). */
const CLIENT_MAX = 64;
const NAME = /^[a-z0-9._-]{1,64}$/;
const CODE_SHAPE = /^\d{6}$/;
/** Rows shown on Messaging costs (the lesson's four customers fit). */
const BILL_ROWS = 6;

export const smsText = (code: string): string => `Your Nordvik sign-in code is ${code}. It expires in ${CODE_MINUTES} minutes.`;

/** The lab's bound on a mode's recorded requests until Reset; past it every request is a 503, whatever the name. */
export const MAX_ASKS = 5000;

// Counts cast to int, so node-postgres reads numbers.
export const LOCK_SQL = "SELECT pg_advisory_xact_lock(hashtext($1))";
export const COUNT_ASKS_SQL = "SELECT count(*)::int AS n FROM sms_asks WHERE scope = $1";
export const COUNT_CLIENT_SQL = "SELECT count(*)::int AS n FROM sms_asks WHERE scope = $1 AND client = $2 AND asked_at > now() - make_interval(mins => $3)";
export const COUNT_CUSTOMER_SQL = "SELECT count(*)::int AS n FROM sms_asks WHERE scope = $1 AND name = $2 AND asked_at > now() - make_interval(mins => $3)";
export const COUNT_TODAY_SQL = "SELECT count(*)::int AS n FROM sms_asks WHERE scope = $1 AND asked_at >= date_trunc('day', now())";
/** Every request the policy let through, by the name it asked for. */
export const ASK_SQL = "INSERT INTO sms_asks (scope, name, client) VALUES ($1, $2, $3)";
/**
 * A code reserved for the name's number on file, if it has one (no row otherwise): one statement either way, so a name
 * with a number costs what one without does. Carries the code: never traced.
 */
export const RESERVE_SQL = `WITH target AS (
  SELECT p.customer_id, p.phone FROM sms_phones p JOIN customers c ON c.id = p.customer_id WHERE p.scope = $1 AND c.username = $2),
added AS (
  INSERT INTO sms_sends (scope, customer_id, client, code) SELECT $1, customer_id, $3, $4 FROM target RETURNING id)
SELECT added.id, target.phone FROM added, target`;
/** The provider answered "sent": from now on (and for 10 minutes) the code can sign its customer in. */
export const TEXTED_SQL = "UPDATE sms_sends SET texted_at = now() WHERE id = $1 AND texted_at IS NULL AND NOT dropped";
/**
 * The text was never sent: the code can never sign anyone in. The row stays, so no try ever made is forgotten (N1: rows
 * are never deleted, and only texted codes can be tried at all).
 */
export const DROP_SQL = "UPDATE sms_sends SET dropped = true WHERE id = $1 AND texted_at IS NULL";
/**
 * The customer, their failed tries in this mode in the last hour (over all their codes: `sms_tries`, one row per try,
 * never deleted), and their newest texted code of this mode with its tries (carries the code: never traced). A code
 * reserved but not yet texted, or never texted, is no code to try.
 */
export const CODE_STATE_SQL = `SELECT c.id AS customer_id, c.username, c.role, c.email,
       (SELECT count(*) FROM sms_tries t WHERE t.scope = $1 AND t.customer_id = c.id AND NOT t.ok
          AND t.tried_at > now() - interval '${FAILED_TRIES_MINUTES} minutes')::int AS failed,
       s.id, s.code, (SELECT count(*) FROM sms_tries t WHERE t.send_id = s.id)::int AS attempts,
       (s.used_at IS NULL AND s.texted_at > now() - interval '${CODE_MINUTES} minutes') AS live
  FROM customers c
  LEFT JOIN LATERAL (SELECT id, code, used_at, texted_at FROM sms_sends
                      WHERE scope = $1 AND customer_id = c.id AND texted_at IS NOT NULL AND NOT dropped
                      ORDER BY id DESC LIMIT 1) s ON true
 WHERE c.username = $2`;
/** One try at a code, right or wrong (never deleted, so no try is ever forgotten). */
export const TRY_SQL = "INSERT INTO sms_tries (scope, customer_id, send_id, ok) VALUES ($1, $2, $3, $4)";
export const USE_SQL = "UPDATE sms_sends SET used_at = now() WHERE id = $1 AND used_at IS NULL RETURNING id";
/**
 * This month's bill for a mode, from the portal's own receipts: every code Fjordtext answered "sent" for (texted_at),
 * per customer and the number it went to, most first. A code never texted, or dropped, costs nothing.
 */
export const BILL_SQL = `SELECT c.full_name, p.phone, count(*)::int AS messages
  FROM sms_sends s
  JOIN customers c ON c.id = s.customer_id
  JOIN sms_phones p ON p.scope = s.scope AND p.customer_id = s.customer_id
 WHERE s.scope = $1 AND s.texted_at >= date_trunc('month', now())
 GROUP BY c.full_name, p.phone
 ORDER BY messages DESC, p.phone`;

/** A request for a code: a plain object with exactly one key, `customer`, a customer name; else null. */
export function parseSmsRequest(body: unknown): { customer: string } | null {
  if (typeof body !== "object" || body === null || Array.isArray(body) || Object.getPrototypeOf(body) !== Object.prototype) return null;
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== "customer") return null;
  const customer = (body as Record<string, unknown>)["customer"];
  return typeof customer === "string" && NAME.test(customer) ? { customer } : null;
}

type Queryable = Pick<pg.PoolClient, "query">;

const count = async (q: Queryable, sql: string, params: unknown[]) => Number((await q.query<{ n: number }>(sql, params)).rows[0]?.n ?? 0);
const sentLog = (q: Queryable, scope: string): SentLog => ({
  byClient: (client, minutes) => count(q, COUNT_CLIENT_SQL, [scope, client, minutes]),
  byCustomer: (customer, minutes) => count(q, COUNT_CUSTOMER_SQL, [scope, customer, minutes]),
  today: () => count(q, COUNT_TODAY_SQL, [scope]),
});

/** Runs `fn` in a transaction that holds this scope's advisory lock, so a check and its record never race. */
async function locked<T>(db: pg.Pool, scope: string, fn: (q: Queryable) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query(LOCK_SQL, [scope]);
    const value = await fn(client);
    await client.query("COMMIT");
    return value;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

const sameCode = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

interface CodeState {
  customer_id: number;
  username: string;
  role: string;
  email: string;
  failed: number;
  id: number | null;
  code: string | null;
  attempts: number | null;
  live: boolean | null;
}

/** The customer `username`, when `typed` is their live code of this mode; each try is counted, a right code used up. */
async function useCode(deps: PortalDeps, username: string, typed: string): Promise<PortalUser | undefined> {
  return locked(deps.db, scopeOf(deps), async (q) => {
    const state = (await q.query<CodeState>(CODE_STATE_SQL, [scopeOf(deps), username])).rows[0];
    if (!state || state.failed >= FAILED_TRIES_CAP || state.id === null || !state.live || (state.attempts ?? CODE_TRIES) >= CODE_TRIES) return undefined;
    const right = sameCode(state.code ?? "", typed);
    await q.query(TRY_SQL, [scopeOf(deps), state.customer_id, state.id, right]);
    if (!right) return undefined;
    if ((await q.query(USE_SQL, [state.id])).rowCount !== 1) return undefined;
    return { id: state.customer_id, username: state.username, role: state.role, email: state.email };
  });
}

/**
 * The answer to a request for a code, the same for every name: accepted (202, the text, if any, goes out afterwards),
 * limited by the mode's policy (429), or the portal can't take requests right now (503: its database, or the lab's
 * bound on recorded requests).
 */
type Answer = "accepted" | "limited" | "unavailable";
const STATUS: Record<Answer, number> = { accepted: 202, limited: 429, unavailable: 503 };

/**
 * Texts sent to the provider at once, per mode, and texts waiting for a turn (N2). A request takes its place before it
 * is answered, so with every place taken it is a 503 before any 202, whatever the name (CR-2).
 */
export const SENDS_IN_FLIGHT = 8;
export const SENDS_WAITING = 64;

/** One place in the queue: send its text (the place is given back once the text has been tried), or give it back. */
export interface QueuePlace {
  send(task: () => Promise<void>): Promise<void>;
  release(): void;
}

export interface SendQueue {
  /** A place for one text, or null when every place (in flight and waiting) is taken. */
  take(): QueuePlace | null;
  readonly active: number;
  readonly waiting: number;
}

/** A bounded queue for the background sends: they never pile up sockets or memory, whatever a flood does. */
export function sendQueue(inFlight = SENDS_IN_FLIGHT, waiting = SENDS_WAITING): SendQueue {
  let taken = 0;
  let active = 0;
  const queue: Array<() => void> = [];
  const next = () => {
    while (active < inFlight && queue.length > 0) {
      active++;
      queue.shift()!();
    }
  };
  return {
    take() {
      if (taken >= inFlight + waiting) return null;
      taken++;
      let held = true;
      const giveBack = () => {
        if (!held) return;
        held = false;
        taken--;
      };
      return {
        release: giveBack,
        send(task) {
          if (!held) return Promise.resolve();
          return new Promise<void>((done) => {
            queue.push(() => {
              void task()
                .catch(() => {})
                .finally(() => {
                  active--;
                  giveBack();
                  done();
                  next();
                });
            });
            next();
          });
        },
      };
    },
    get active() {
      return active;
    },
    get waiting() {
      return queue.length;
    },
  };
}

export function smsRouter(deps: PortalDeps, policy: SmsPolicy, provider: SmsProvider = smsProvider(process.env["SMS_URL"]), queue: SendQueue = sendQueue()): Router {
  const scope = scopeOf(deps);
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });

  // A six-digit secret is only ever a code: it never reaches the password check, whose statement is traced (T3-2).
  const signIn: SignIn = async (req, res, kit) => {
    const typed = kit.secret.replace(/\s/g, "");
    if (!CODE_SHAPE.test(typed)) return passwordSignIn(req, res, kit);
    const user = await useCode(deps, kit.username, typed);
    if (!user) return kit.refuse(SMS_TEXT.badCode);
    kit.start(user);
    kit.land(user);
  };
  const officeLinks = [{ href: "/messaging", label: "Messaging costs" }];
  // The sign-in page itself stays as it is (one more line would not fit the Victim pane); `login/code` is the page the
  // portal's text-message sign-in starts from.
  const p = createPortal(deps, { officeLinks, signIn });

  /**
   * A request for a code for `name`: under the scope's lock, the mode's policy, then the request recorded and, when the
   * name has a number on file, a code reserved (the client recorded is `req.ip`, cut). The lock and the connection are
   * let go before anything else happens: the text itself is `later`, which the caller runs once its answer has left
   * (I1: no pooled connection ever waits on the provider).
   */
  async function askFor(req: Request, name: string): Promise<{ answer: Answer; later?: () => Promise<void> }> {
    // Computed once: the policy counts, and the records keep, this very value (CR-5).
    const client = (req.ip ?? "").slice(0, CLIENT_MAX);
    // A place for the text first: with none free, the same 503 for every name, and nothing recorded (CR-2).
    const place = queue.take();
    if (!place) {
      note(`sms: customer=${name} → send queue full`);
      return { answer: "unavailable" };
    }
    let reserved: "limited" | "full" | { id: number; phone: string; code: string } | undefined;
    try {
      reserved = await locked(deps.db, scope, async (q) => {
        if ((await count(q, COUNT_ASKS_SQL, [scope])) >= MAX_ASKS) return "full";
        if (!(await policy.mayText({ customer: name, client }, sentLog(q, scope)))) return "limited";
        await q.query(ASK_SQL, [scope, name, client]);
        const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
        const row = (await q.query<{ id: number; phone: string }>(RESERVE_SQL, [scope, name, client, code])).rows[0];
        return row ? { id: row.id, phone: row.phone, code } : undefined;
      });
    } catch {
      // Nothing of the error: a failed statement may be the one that carries the code.
      place.release();
      note(`sms: customer=${name} → failed`);
      return { answer: "unavailable" };
    }
    if (reserved === undefined || typeof reserved === "string") place.release();
    if (reserved === "full") {
      note(`sms: customer=${name} → refused (the lab's bound)`);
      return { answer: "unavailable" };
    }
    if (reserved === "limited") {
      note(`sms: customer=${name} → limited`);
      return { answer: "limited" };
    }
    if (reserved === undefined) {
      note(`sms: customer=${name} → no number`);
      return { answer: "accepted" };
    }
    const r = reserved;
    return {
      answer: "accepted",
      // In its place in the queue: at most SENDS_IN_FLIGHT at once and SENDS_WAITING behind them (N2).
      later: async () =>
        place.send(async () => {
          let outcome: "sent" | "refused" | "down";
          try {
            outcome = await provider.send(deps.mode, r.phone, smsText(r.code));
          } catch {
            outcome = "down";
          }
          if (outcome !== "sent") {
            await deps.db.query(DROP_SQL, [r.id]).catch(() => {});
            // The real reason the text didn't go out (CR-5).
            note(`sms: customer=${name} → ${outcome === "refused" ? "refused by the provider" : "provider down"}`);
            return;
          }
          // The receipt: the code becomes triable, and billed, only now that it has been texted (N1, CR-1).
          await deps.db.query(TEXTED_SQL, [r.id]).catch(() => {});
          note(`sms: customer=${name} → sent`);
        }),
    };
  }

  /** Answers, then (once the answer has left) sends the text, if there is one. */
  const after = (res: Response, later: (() => Promise<void>) | undefined) => {
    if (!later) return;
    // A client that left while the request waited has already had its `close`: nothing would run `later`, and its
    // place in the send queue would never come back. The request was recorded, so the text goes out as for any other.
    if (res.destroyed || res.closed || res.writableFinished) void later();
    else afterResponse(res, () => void later());
  };

  // The web form: the customer's name, then the code form that posts to the sign-in.
  const askForm = (message?: string) =>
    html`<h1>Sign in with a text message</h1>
${message ? html`<p class="alert" role="alert">${message}</p>` : html`<p class="muted">We text a 6-digit code to the phone number on your account.</p>`}
<form method="post" action="${p.base}/login/code" class="row-form" autocomplete="off">
<label>Customer name<input name="${FIELD_USER}" ${QUIET} required></label>
<button type="submit">Text me a code</button>
</form>
<p class="small"><a href="${p.base}/login">Sign in with your password</a></p>`;
  p.router.get("/login/code", (req, res) => {
    p.send(res, portal("Sign in with a text message", p.nav(req), askForm()));
  });
  p.router.post("/login/code", async (req, res) => {
    const raw = (req.body as Record<string, unknown> | undefined)?.[FIELD_USER];
    const name = typeof raw === "string" ? raw.trim() : "";
    if (!NAME.test(name)) return p.send(res, portal("Sign in with a text message", p.nav(req), askForm(SMS_TEXT.noName)), 400);
    const { answer, later } = await askFor(req, name);
    if (answer !== "accepted") {
      return p.send(res, portal("Sign in with a text message", p.nav(req), askForm(answer === "limited" ? SMS_TEXT.limited : SMS_TEXT.down)), STATUS[answer]);
    }
    after(res, later);
    p.send(
      res,
      portal(
        "Sign in with a text message",
        p.nav(req),
        html`<h1>Sign in with a text message</h1>
<p class="notice" role="status">${SMS_TEXT.sent}</p>
<form method="post" action="${p.base}/login" class="row-form" autocomplete="off">
<input type="hidden" name="next" value="">
<label>Customer name<input name="${FIELD_USER}" value="${name}" ${QUIET} required></label>
<label>Code<input name="${FIELD_SECRET}" inputmode="numeric" maxlength="6" ${QUIET} required></label>
<button type="submit">Sign in</button>
</form>`,
      ),
    );
  });

  // Messaging costs: this month's texts for this mode, from the portal's own receipts (CR-1).
  p.router.get("/messaging", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const nav = { ...p.nav(req), user: { username: user.username, role: user.role } };
    if (user.role !== "admin") {
      p.send(
        res,
        portal("No access", nav, html`<h1>No access to Messaging costs</h1><p class="alert" role="alert">${SMS_TEXT.denied}</p><p><a class="button" href="${p.base}/invoices">Back to my invoices</a></p>`),
        403,
      );
      return;
    }
    const office = officeBar(nav, officeLinks.map((l) => ({ href: `${p.base}${l.href}`, label: l.label })));
    const head = html`<div class="head-row"><h1>Messaging costs</h1><p class="report-scope">Fjordtext SMS · sent this month</p></div>`;
    let bill: Array<{ full_name: string; phone: string; messages: number }>;
    try {
      bill = (await deps.db.query<{ full_name: string; phone: string; messages: number }>(BILL_SQL, [scope])).rows;
    } catch {
      p.send(res, page("Messaging costs", html`${office}<main>${head}<p class="alert" role="alert">${SMS_TEXT.billDown}</p></main>`));
      return;
    }
    const messages = bill.reduce((n, r) => n + r.messages, 0);
    const rows = bill.slice(0, BILL_ROWS);
    p.send(
      res,
      page(
        "Messaging costs",
        html`${office}
<main>${head}
<p class="bill-summary">${`${messages} messages · ${sekOre(messages * PRICE_ORE)}`}</p>
${rows.length
  ? html`<table class="report-people">
<thead><tr><th scope="col">Customer</th><th scope="col">Number</th><th scope="col" class="num">Messages</th><th scope="col" class="num">Cost</th></tr></thead>
<tbody>${rows.map((r) => html`<tr><td class="cell-clip">${r.full_name}</td><td>${r.phone}</td><td class="num">${r.messages}</td><td class="num">${sekOre(r.messages * PRICE_ORE)}</td></tr>`)}</tbody>
</table>`
  : html`<p class="muted">No messages this month.</p>`}
</main>`,
      ),
    );
  });

  // The API is an Express app of its own, so a setting the mode gives it (Naive's trust proxy) stays on its route.
  const api = express();
  api.disable("x-powered-by");
  policy.configure?.(api);
  const answer = (res: Response, status: number, body: object) => res.status(status).type("json").setHeader("cache-control", "no-store").send(JSON.stringify(body));
  api.post("/api/sign-in/sms", express.json({ limit: "1kb", strict: true }), async (req, res) => {
    const asked = req.is("application/json") ? parseSmsRequest(req.body) : null;
    if (!asked) {
      note("sms: malformed request → refused");
      return answer(res, 400, { error: SMS_TEXT.malformed });
    }
    const { answer: outcome, later } = await askFor(req, asked.customer);
    after(res, later);
    answer(res, STATUS[outcome], outcome === "accepted" ? { status: SMS_TEXT.sent } : { error: outcome === "limited" ? SMS_TEXT.limited : SMS_TEXT.down });
  });
  // A body the parser refused (malformed JSON, over 1 KiB): the same 400 as any other malformed request.
  api.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    void _next;
    note("sms: malformed request → refused");
    answer(res, 400, { error: SMS_TEXT.malformed });
  });
  // Mounted as Express mounts a sub-app: the request and response take the API's prototypes inside it (so req.ip reads
  // the API's settings) and get the portal's back for whatever handles them next (T3-1).
  p.router.use((req, res, next) => {
    const parent = req.app as Express;
    api(req, res, (err?: unknown) => {
      Object.setPrototypeOf(req, parent.request);
      Object.setPrototypeOf(res, parent.response);
      next(err);
    });
  });
  return p.router;
}
