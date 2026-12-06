// The customer portal's shared plumbing for lesson routers: home, sign-in, sessions, invoices, the
// back office, password reset and sign-out. Ordinary, safe code (constant SQL, bound parameters,
// escaped views); it is where an exploit lands, not a lesson's vulnerability. A lesson mounts its own
// feature routes on the returned router and adds header links with `opts.links`; the A07 lessons
// replace the sign-in (`signIn`), the session check (`gate`), where the token travels (`transport`)
// or a built-in route (`builtin`), and their flaw lives in what they pass in, in their mode files.
import { randomInt, timingSafeEqual } from "node:crypto";
import express from "express";
import type { Request, Response, Router } from "express";
import { sendMail } from "./mailer.ts";
import { cookieTransport, createSessions } from "./session.ts";
import type { SessionTransport, SessionUser, Sessions } from "./session.ts";
import { traceDbError, traceSql } from "./trace.ts";
import type { PortalDeps } from "./variants/index.ts";
import { CUSTOMERS_SHOWN, FIELD_ADDRESS, FIELD_CODE, FIELD_SECRET, FIELD_USER, INVOICES_SHOWN, adminPage, homePage, invoicesPage, loginPage, resetPage, withCarry } from "./views.ts";
import type { Invoice, PortalCustomer, PortalNav, Safe } from "./views.ts";

/**
 * Runs `fn` once the answer has left: on `finish`, or on `close` when the client went away before
 * it finished (a reset code asked for is still sent). Never twice.
 */
export function afterResponse(res: Response, fn: () => void): void {
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    fn();
  };
  res.once("finish", once);
  res.once("close", once);
}

/** A customer's role, as the back office guard decides on it. */
export type Role = "customer" | "admin";

// The signed-in customer of a request, as the portal's router saw it first (the session store's answer,
// before any gate). The A02 pages (preferences, share links) read it: they are mounted on this router
// and are not given the Portal. It never decides who may do what by itself.
const seenUsers = new WeakMap<Request, SessionUser>();

/** The customer this request's session belongs to (nothing when there is none, or a sign-in code is still pending). */
export function sessionUserOf(req: Request): SessionUser | undefined {
  const user = seenUsers.get(req);
  return user && user.stage === undefined ? user : undefined;
}

export interface Portal {
  router: Router;
  sessions: Sessions;
  /** `/v/<variant>/<mode>`; also the session cookie's path (with a trailing slash). */
  base: string;
  /** How this mode carries its session token (the cookie unless the lesson says otherwise). */
  transport: SessionTransport;
  /** The request's session token, as the transport reads it. */
  token(req: Request): string | undefined;
  /**
   * The signed-in customer, read through the transport and admitted by the gate, or undefined; it
   * sends nothing. A07 routes use this (or `signedIn`), never `sessions.get(tokenOf(req))`, which
   * bypasses both: it would read the cookie under a URL transport and admit a session whose sign-in
   * code is still pending.
   */
  admitted(req: Request): SessionUser | undefined;
  /** The header's navigation for this request: the base, the signed-in customer and the lesson's links. */
  nav(req: Request): PortalNav;
  /** The current customer, or (having sent a redirect to sign in) undefined. */
  signedIn(req: Request, res: Response): SessionUser | undefined;
  /** Sends a page as HTML, never cached. */
  send(res: Response, body: string, status?: number): void;
}

/** A customer as a sign-in finds them; `email` is the stored address, the only one mail goes to. */
export interface PortalUser {
  id: number;
  username: string;
  role: string;
  email: string;
}

/** What a mode's sign-in works with: the form's fields, read once, and the portal's own steps. */
export interface SignInKit {
  deps: PortalDeps;
  sessions: Sessions;
  base: string;
  /** The form's `customer` field. */
  username: string;
  /** The form's `secret` field. */
  secret: string;
  /** The password check (CHECK_SQL: bcrypt once, against a dummy hash for a name nobody has), with the customer's email; traced. */
  check(): Promise<PortalUser | undefined>;
  /** The customer by username only, with the password hash; traced. */
  lookup(): Promise<(PortalUser & { password_hash: string }) | undefined>;
  /** Starts a session (a fresh token, or `token` adopted), hands it out with the transport, traces it. */
  start(user: PortalUser, opts?: { token?: string; stage?: "code" }): string;
  /** Redirects (303) to the role's page (or where `loginNext` says), with the transport's `carry`. */
  land(user: PortalUser): void;
  /** Answers with the sign-in page and `message`; `form: false` leaves out the form (a "Try again" link). */
  refuse(message: string, opts?: { status?: number; form?: boolean }): void;
}

export type SignIn = (req: Request, res: Response, kit: SignInKit) => Promise<void>;
/** Whether a session may use the signed-in pages. */
export type Gate = (user: SessionUser, req: Request) => boolean;

export interface PortalOptions {
  /** The mount path, when it is not a lesson mode's `/v/<variant>/<mode>` (the plain portal's `/app`). */
  base?: string;
  /** Extra header links after Home; `href` is relative to the mode's base (`/search`). */
  links?: Array<{ href: string; label: string }>;
  /**
   * Where a sign-in goes, given the form's `next` field and the role's page (`landing`: the back office
   * or the invoices); the open-redirect lessons' seam. When it returns undefined, or without it, a
   * sign-in lands on the role's page.
   */
  loginNext?: (req: Request, next: string, landing: string) => string | undefined;
  /** Links each invoice in "My invoices" to its own page (`href` as given); without it the list has no links. */
  invoiceLink?: (i: Invoice) => string;
  /** A script "My invoices" loads, as a path under the mode's base (`menu.js`); without it the page has none. */
  invoicesScript?: string;
  /** Links in the back office's header (a lesson's back-office pages); `href` is relative to the mode's base. */
  officeLinks?: Array<{ href: string; label: string }>;
  /** The sign-in (POST login). Default: `check`, then `start` and `land`, else `refuse(MESSAGES.invalid)`. */
  signIn?: SignIn;
  /** Extra fields inside the sign-in form (a remember-me box, a form token). */
  loginFields?: (req: Request) => Safe;
  /** `signedIn()` admits a session only when this passes. Default: no sign-in code pending. */
  gate?: Gate;
  /** The built-in routes a lesson replaces with its own: `reset` (GET/POST reset), `logout`. Both on by default. */
  builtin?: { reset?: boolean; logout?: boolean };
  /** Where the session token travels. Default: the HttpOnly cookie. */
  transport?: SessionTransport;
  /**
   * The answer to a request for a reset code, given whether the address is registered. Default: the
   * neutral "If … is registered" notice and the code form. Only Vulnerable and Naive modes set it (the
   * user-enumeration lesson's seam); a Fixed mode never does.
   */
  resetNotice?: (address: string, known: boolean) => { notice: string; stage: "ask" | "code" };
  /** The service notice (A10): read once per request, shown as a banner on every page the portal sends. */
  notice?: () => Promise<string | undefined>;
  /**
   * The role the back office guard (GET admin) decides on, given the session's own. Default: the session's
   * role, so every other variant is unchanged. The A02 preferences-cookie lesson passes one that trusts
   * a cookie (a02/prefs.ts), which is its flaw.
   */
  roleOf?: (req: Request, sessionRole: Role) => Role;
  /** The back office bar's greeting name for this request ("Hello, <name>"); without it, or when it gives none, "Welcome back, <username>". */
  officeHello?: (req: Request) => string | undefined;
  /** Where this request's sign-in form posts, when it is not the page's own address (A02 cleartext-login: the HTTPS origin). */
  loginAction?: (req: Request) => string | undefined;
  /** A button or link in its own cell at the end of each row of "My invoices" (A02: Share with your accountant). */
  invoiceAction?: (i: Invoice, nav: PortalNav) => Safe;
  /** This request's theme for every page the portal sends (A08 insecure-deserialization: the customer's preferences). */
  theme?: (req: Request) => "light" | "contrast" | undefined;
}

// A customer's password is one for every mode, so a new one revokes their remember-me tokens in every
// mode (session-logout's "Keep me signed in"), not only in the mount that changed it.
const REVOKE_REMEMBER_SQL = "DELETE FROM remember_tokens WHERE customer_id = $1";

/**
 * What every password change runs after the new hash is stored: ends the customer's sessions in this
 * mount, revokes their remember-me tokens in every mode, then ends the sessions again, so a restore
 * from a token that ran meanwhile leaves no session behind. Fails closed: when the revoke fails it
 * still ends the sessions and throws, and the caller reports an error instead of success.
 */
export async function endCredentials(deps: PortalDeps, sessions: Sessions, customerId: number): Promise<void> {
  sessions.destroyUser(customerId);
  try {
    traceSql(deps, REVOKE_REMEMBER_SQL, [customerId]);
    await deps.db.query(REVOKE_REMEMBER_SQL, [customerId]);
  } finally {
    sessions.destroyUser(customerId);
  }
}

export const LOGIN_SQL = "SELECT id, username, role FROM customers WHERE username = $1 AND password_hash = crypt($2, password_hash)";
/** A bcrypt hash (cost 8, like the customers') of a random string nobody knows. */
export const DUMMY_HASH = "$2a$08$3xVfE6VYcTPXVnEuKgqf8eU6qG.f5oCiJnr1knVnwxUUyhrisJzkC"; // nosemgrep: generic.secrets.security.detected-bcrypt-hash.detected-bcrypt-hash -- the dummy hash of a random value nobody knows, not a credential; secret-scan:allow
// check()'s statement: bcrypt runs exactly once (the CTE is materialised), against the customer's
// hash or, for a name nobody has, against DUMMY_HASH, so a stranger costs what a wrong password
// costs. The customer's columns come back only when the password matched.
export const CHECK_SQL = `WITH attempt AS MATERIALIZED (
  SELECT c.id, crypt($2, COALESCE(c.password_hash, $3)) = COALESCE(c.password_hash, $3) AS matches
    FROM (SELECT $1::text AS name) typed LEFT JOIN customers c ON c.username = typed.name)
SELECT m.id, m.username, m.role, m.email FROM attempt a JOIN customers m ON a.matches AND m.id = a.id`;
const LOOKUP_SQL = "SELECT id, username, role, email, password_hash FROM customers WHERE username = $1";
const KNOWN_SQL = "SELECT 1 FROM customers WHERE email = $1";
const INVOICES_SQL = `SELECT id, public_id, number, description, amount_sek, status, issued FROM invoices WHERE customer_id = $1 ORDER BY issued DESC, id DESC LIMIT ${INVOICES_SHOWN}`;
/** A reset code lives 15 minutes and allows 5 attempts; then it is dead and the customer asks for a new one. */
const CODE_MINUTES = 15;
const CODE_ATTEMPTS = 5;
// Only the customer's latest code in this mode (`scope`) counts, and every check of it uses up one attempt.
const CHECK_CODE_SQL = `UPDATE password_resets r SET attempts = r.attempts + 1
  FROM customers c
 WHERE r.scope = $1 AND c.email = $2 AND r.customer_id = c.id AND r.used_at IS NULL
   AND r.attempts < ${CODE_ATTEMPTS} AND r.created_at > now() - interval '${CODE_MINUTES} minutes'
   AND r.id = (SELECT max(id) FROM password_resets WHERE scope = $1 AND customer_id = c.id)
RETURNING r.id, r.code, r.customer_id`;
/** At most this many unused codes per customer in CODE_MINUTES, all modes together; past it, the same reply and no new code. */
const CODE_REQUESTS = 3;
// The cap is part of the INSERT, so there is no separate check to race. (Parallel requests can still
// slip a few past it, but only a mode's latest code is ever checked.) It returns the stored address
// of the customer it added a code for: the mail goes there, never to the address the form typed. A
// code belongs to the mode that issued it (`scope`: another mode never accepts it), but the cap
// counts the customer's codes in every mode, because the password they reset is one for all modes:
// CODE_REQUESTS codes of CODE_ATTEMPTS guesses each is the whole budget per window, however many
// modes an attacker spreads it over.
const NEW_CODE_SQL = `WITH added AS (
INSERT INTO password_resets (scope, customer_id, code)
SELECT $1::varchar, c.id, $3 FROM customers c
 WHERE c.email = $2
   AND (SELECT count(*) FROM password_resets r
         WHERE r.customer_id = c.id AND r.used_at IS NULL
           AND r.created_at > now() - interval '${CODE_MINUTES} minutes') < ${CODE_REQUESTS}
RETURNING customer_id, code)
SELECT c.email, a.code FROM added a JOIN customers c ON c.id = a.customer_id`;

export const MESSAGES = {
  invalid: "Invalid username or password.",
  failed: "Something went wrong. Please try again.",
  /** Every refusal of a reset code: no live code (an unknown address, expired, used up) and a wrong one read alike. */
  badCode: "That code is wrong or has expired. Ask for a new one.",
  noSecret: "Choose a new password.",
} as const;

/** The rows of the A07 tables (codes, tokens) belong to one mode: `<variant>/<mode>`. */
export const scopeOf = (deps: PortalDeps): string => `${deps.variant}/${deps.mode}`;

/** A form field as a string ("" when it is missing or not a string). */
export const field = (req: Request, name: string): string => {
  const v = (req.body as Record<string, unknown> | undefined)?.[name];
  return typeof v === "string" ? v : "";
};

const sameCode = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** The default sign-in: the right username and password start a full session. */
export const passwordSignIn: SignIn = async (_req, _res, kit) => {
  const user = await kit.check();
  if (!user) return kit.refuse(MESSAGES.invalid);
  kit.start(user);
  kit.land(user);
};

/** The default gate: a session whose sign-in code is still pending is not signed in. */
const fullSession: Gate = (user) => user.stage === undefined;

/**
 * One mode's portal: its own sessions and cookie path. A successful sign-in redirects as a real portal
 * does: staff to the back office, customers to their invoices.
 */
export function createPortal(deps: PortalDeps, opts: PortalOptions = {}): Portal {
  const { db } = deps;
  const scope = scopeOf(deps);
  const router = express.Router();
  const base = opts.base ?? `/v/${deps.variant}/${deps.mode}`;
  const sessions = createSessions();
  const transport = opts.transport ?? cookieTransport;
  const gate = opts.gate ?? fullSession;
  const token = (req: Request) => transport.read(req);
  /** The signed-in customer whom the gate admits. */
  const admitted = (req: Request): SessionUser | undefined => {
    const user = sessions.get(token(req));
    return user && gate(user, req) ? user : undefined;
  };
  // The notice read for this request, for `nav` (which only has the request).
  const notices = new WeakMap<Request, string>();
  const carryOf = (t: string | undefined) => (t && transport.carry ? transport.carry(t) : undefined);
  const nav = (req: Request): PortalNav => {
    const user = admitted(req);
    const carry = carryOf(token(req));
    const notice = notices.get(req);
    const loginAction = opts.loginAction?.(req);
    const theme = opts.theme?.(req);
    return {
      base,
      ...(theme ? { theme } : {}),
      ...(loginAction ? { loginAction } : {}),
      ...(notice ? { notice } : {}),
      ...(user ? { user: { username: user.username, role: user.role } } : {}),
      ...(opts.links ? { links: opts.links.map((l) => ({ href: `${base}${l.href}`, label: l.label })) } : {}),
      ...(carry ? { carry } : {}),
    };
  };
  const send = (res: Response, body: string, status = 200) => {
    res.status(status).type("html").setHeader("cache-control", "no-store").send(body);
  };
  // The session, for the pages mounted on this router that need to know who is signed in (sessionUserOf).
  router.use((req, _res, next) => {
    const user = sessions.get(token(req));
    if (user) seenUsers.set(req, user);
    next();
  });
  const extraFields = (req: Request) => opts.loginFields?.(req) ?? "";

  const signedIn = (req: Request, res: Response): SessionUser | undefined => {
    const user = admitted(req);
    if (!user) res.redirect(303, `${base}/login`);
    return user;
  };

  if (opts.notice) {
    const read = opts.notice;
    router.use(async (req, _res, next) => {
      try {
        const notice = await read();
        if (notice) notices.set(req, notice);
      } catch {
        // No notice rather than no page.
      }
      next();
    });
  }

  router.get("/", async (req, res) => {
    const { rows } = await db.query<{ n: string }>("SELECT count(*) AS n FROM customers WHERE role = 'customer'");
    send(res, homePage(Number(rows[0]?.n ?? 0), nav(req)));
  });

  router.get("/login", (req, res) => {
    const next = req.query["next"];
    send(res, loginPage(nav(req), undefined, typeof next === "string" ? next : "", extraFields(req)));
  });

  router.post("/login", async (req, res) => {
    // The fields are named `customer` and `secret`, not username/password: password managers ignore
    // every opt-out and pop up over a field they take for a login.
    const username = field(req, FIELD_USER);
    const secret = field(req, FIELD_SECRET);
    let started: string | undefined;
    const kit: SignInKit = {
      deps,
      sessions,
      base,
      username,
      secret,
      async check() {
        const params = [username, secret, DUMMY_HASH];
        traceSql(deps, CHECK_SQL, params);
        const { rows } = await db.query<PortalUser>(CHECK_SQL, params);
        const user = rows[0];
        return user ? { id: user.id, username: user.username, role: user.role, email: user.email } : undefined;
      },
      async lookup() {
        traceSql(deps, LOOKUP_SQL, [username]);
        const { rows } = await db.query<PortalUser & { password_hash: string }>(LOOKUP_SQL, [username]);
        return rows[0];
      },
      start(user, o = {}) {
        const session = { id: user.id, username: user.username, role: user.role, ...(o.stage ? { stage: o.stage } : {}) };
        let t: string;
        if (o.token) {
          sessions.adopt(o.token, session);
          t = o.token;
        } else {
          t = sessions.create(session);
        }
        transport.write(res, base, t);
        started = t;
        deps.trace({
          variant: deps.variant,
          mode: deps.mode,
          kind: "session",
          detail: `${o.token ? "signed in on the token the request brought" : "new session"} for ${user.username}${o.stage ? ", sign-in code pending" : ""}`,
        });
        return t;
      },
      land(user) {
        const landing = user.role === "admin" ? "admin" : "invoices";
        const to = opts.loginNext?.(req, field(req, "next"), landing) ?? landing;
        res.redirect(303, withCarry(to, carryOf(started)));
      },
      refuse(message, o = {}) {
        send(res, loginPage(nav(req), message, field(req, "next"), extraFields(req), o.form ?? true), o.status ?? 200);
      },
    };
    try {
      await (opts.signIn ?? passwordSignIn)(req, res, kit);
    } catch (err) {
      traceDbError(deps, err);
      // A session the sign-in had already started is not left behind half-done.
      if (started) sessions.destroy(started);
      if (!res.headersSent) {
        if (started) transport.clear(res, base);
        kit.refuse(MESSAGES.failed);
      }
    }
  });

  router.get("/invoices", async (req, res) => {
    const user = signedIn(req, res);
    if (!user) return;
    const { rows } = await db.query<Invoice>(INVOICES_SQL, [user.id]);
    const { rows: count } = await db.query<{ n: string }>("SELECT count(*) AS n FROM invoices WHERE customer_id = $1", [user.id]);
    send(
      res,
      invoicesPage({ ...nav(req), user: { username: user.username, role: user.role } }, rows, Number(count[0]?.n ?? 0), {
        ...(opts.invoiceLink ? { linkTo: opts.invoiceLink } : {}),
        ...(opts.invoicesScript ? { script: opts.invoicesScript } : {}),
        ...(opts.invoiceAction ? { action: (i: Invoice) => opts.invoiceAction!(i, nav(req)) } : {}),
      }),
    );
  });

  router.get("/admin", async (req, res) => {
    const user = signedIn(req, res);
    if (!user) return;
    // The guard decides on the session's role unless the mode says otherwise (roleOf).
    const role = opts.roleOf ? opts.roleOf(req, user.role === "admin" ? "admin" : "customer") : user.role;
    if (role !== "admin") {
      res.redirect(303, withCarry(`${base}/invoices`, carryOf(token(req))));
      return;
    }
    const { rows: stats } = await db.query<{ open_count: string; open_total: string; customers: string }>(
      `SELECT count(*) FILTER (WHERE status <> 'paid') AS open_count,
              COALESCE(sum(amount_sek) FILTER (WHERE status <> 'paid'), 0) AS open_total,
              (SELECT count(*) FROM customers WHERE role = 'customer') AS customers
         FROM invoices`,
    );
    const { rows: customers } = await db.query<PortalCustomer>(`SELECT username, email, role FROM customers ORDER BY id LIMIT ${CUSTOMERS_SHOWN}`);
    const { rows: count } = await db.query<{ n: string }>("SELECT count(*) AS n FROM customers");
    const s = stats[0]!;
    send(
      res,
      adminPage(
        { ...nav(req), user: { username: user.username, role } },
        { openCount: Number(s.open_count), openTotal: Number(s.open_total), customers: Number(s.customers) },
        customers,
        Number(count[0]?.n ?? 0),
        (opts.officeLinks ?? []).map((l) => ({ href: `${base}${l.href}`, label: l.label })),
        opts.officeHello?.(req),
      ),
    );
  });

  if (opts.builtin?.reset !== false) {
    router.get("/reset", (req, res) => {
      send(res, resetPage(nav(req), { stage: "ask" }));
    });

    router.post("/reset", async (req, res) => {
      const address = field(req, FIELD_ADDRESS).trim();
      const body = req.body as Record<string, unknown> | undefined;
      if (!body || !(FIELD_CODE in body)) {
        // Asking for a code: the answer is the same whether or not the address is registered, and
        // whether or not the cap allowed a new code. The code goes to the address the database
        // holds for the customer, never to one from the request. The mail goes out only once the
        // answer has been sent, so a registered address doesn't take longer to answer than an
        // unknown one (sendMail never rejects).
        const { rows } = await db.query<{ email: string; code: string }>(NEW_CODE_SQL, [scope, address, String(randomInt(0, 1_000_000)).padStart(6, "0")]);
        const added = rows[0];
        if (added) {
          afterResponse(res, () => {
            void sendMail(deps, { to: added.email, subject: "Your Nordvik reset code", text: `Your code is ${added.code}. It is valid for ${CODE_MINUTES} minutes.` });
          });
        }
        // A user-enumeration seam for the Vulnerable and Naive modes only: their answer says whether the
        // address is registered. Fixed modes and the plain portal leave it out and keep the neutral answer.
        if (opts.resetNotice) {
          const known = added !== undefined || (await db.query(KNOWN_SQL, [address])).rows.length > 0;
          const answer = opts.resetNotice(address, known);
          send(res, resetPage(nav(req), answer.stage === "ask" ? { stage: "ask", notice: answer.notice } : { stage: "code", address, notice: answer.notice }));
          return;
        }
        send(res, resetPage(nav(req), { stage: "code", address }));
        return;
      }
      const secret = field(req, FIELD_SECRET);
      if (!secret) {
        send(res, resetPage(nav(req), { stage: "code", address, message: MESSAGES.noSecret }));
        return;
      }
      const { rows } = await db.query<{ id: number; code: string; customer_id: number }>(CHECK_CODE_SQL, [scope, address]);
      const reset = rows[0];
      // No live code and a wrong code get one answer, so the code step doesn't tell which addresses
      // have a code (and so are registered).
      if (!reset || !sameCode(reset.code, field(req, FIELD_CODE).trim())) {
        send(res, resetPage(nav(req), { stage: "code", address, message: MESSAGES.badCode }));
        return;
      }
      // Use the code up first, so two requests with the same code change the password only once.
      const used = await db.query("UPDATE password_resets SET used_at = now() WHERE id = $1 AND used_at IS NULL", [reset.id]);
      if (used.rowCount !== 1) {
        send(res, resetPage(nav(req), { stage: "code", address, message: MESSAGES.badCode }));
        return;
      }
      await db.query("UPDATE customers SET password_hash = crypt($2, gen_salt('bf', 8)) WHERE id = $1", [reset.customer_id, secret]);
      // A new password ends every session signed in with the old one (this request's, if it had one),
      // and every remember-me token that could start a new one.
      try {
        await endCredentials(deps, sessions, reset.customer_id);
      } catch (err) {
        traceDbError(deps, err);
        send(res, resetPage(nav(req), { stage: "code", address, message: MESSAGES.failed }), 500);
        return;
      }
      send(res, resetPage(nav(req), { stage: "done" }));
    });
  }

  if (opts.builtin?.logout !== false) {
    router.post("/logout", (req, res) => {
      sessions.destroy(token(req));
      transport.clear(res, base);
      res.redirect(303, "login");
    });
  }

  return { router, sessions, base, transport, token, admitted, nav, signedIn, send };
}
