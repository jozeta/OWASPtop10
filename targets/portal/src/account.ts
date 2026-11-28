// The customer portal's shared plumbing for lesson routers: home, sign-in, sessions, invoices, the
// back office, password reset and sign-out. Ordinary, safe code (constant SQL, bound parameters,
// escaped views); it is where an exploit lands, not a lesson's vulnerability. A lesson mounts its own
// feature routes on the returned router and adds header links with `opts.links`.
import { randomInt, timingSafeEqual } from "node:crypto";
import express from "express";
import type { Request, Response, Router } from "express";
import { clearSessionCookie, createSessions, setSessionCookie, tokenOf } from "./session.ts";
import type { SessionUser, Sessions } from "./session.ts";
import { traceDbError, traceSql } from "./trace.ts";
import type { PortalDeps } from "./variants/index.ts";
import { CUSTOMERS_SHOWN, FIELD_ADDRESS, FIELD_CODE, FIELD_SECRET, FIELD_USER, INVOICES_SHOWN, adminPage, homePage, invoicesPage, loginPage, resetPage } from "./views.ts";
import type { Invoice, PortalCustomer, PortalNav } from "./views.ts";

export interface Portal {
  router: Router;
  sessions: Sessions;
  /** `/v/<variant>/<mode>`; also the session cookie's path (with a trailing slash). */
  base: string;
  /** The header's navigation for this request: the base, the signed-in customer and the lesson's links. */
  nav(req: Request): PortalNav;
  /** The current customer, or (having sent a redirect to sign in) undefined. */
  signedIn(req: Request, res: Response): SessionUser | undefined;
  /** Sends a page as HTML, never cached. */
  send(res: Response, body: string, status?: number): void;
}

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
}

export const LOGIN_SQL = "SELECT id, username, role FROM customers WHERE username = $1 AND password_hash = crypt($2, password_hash)";
const INVOICES_SQL = `SELECT id, public_id, number, description, amount_sek, status, issued FROM invoices WHERE customer_id = $1 ORDER BY issued DESC, id DESC LIMIT ${INVOICES_SHOWN}`;
/** A reset code lives 15 minutes and allows 5 attempts; then it is dead and the customer asks for a new one. */
const CODE_MINUTES = 15;
const CODE_ATTEMPTS = 5;
// Only the customer's latest code counts, and every check of it uses up one attempt.
const CHECK_CODE_SQL = `UPDATE password_resets r SET attempts = r.attempts + 1
  FROM customers c
 WHERE c.email = $1 AND r.customer_id = c.id AND r.used_at IS NULL
   AND r.attempts < ${CODE_ATTEMPTS} AND r.created_at > now() - interval '${CODE_MINUTES} minutes'
   AND r.id = (SELECT max(id) FROM password_resets WHERE customer_id = c.id)
RETURNING r.id, r.code, r.customer_id`;
/** At most this many unused codes per customer in CODE_MINUTES; past it, the same reply and no new code. */
const CODE_REQUESTS = 3;
// The cap is part of the INSERT, so there is no separate check to race. (Parallel requests can still
// slip a few past it, but only the latest code is ever checked, so they buy no extra guesses.)
const NEW_CODE_SQL = `INSERT INTO password_resets (customer_id, code)
SELECT c.id, $2 FROM customers c
 WHERE c.email = $1
   AND (SELECT count(*) FROM password_resets r
         WHERE r.customer_id = c.id AND r.used_at IS NULL
           AND r.created_at > now() - interval '${CODE_MINUTES} minutes') < ${CODE_REQUESTS}`;

export const MESSAGES = {
  invalid: "Invalid username or password.",
  failed: "Something went wrong. Please try again.",
  wrongCode: "That code is wrong.",
  expired: "This code has expired. Ask for a new one.",
  noSecret: "Choose a new password.",
} as const;

const field = (req: Request, name: string): string => {
  const v = (req.body as Record<string, unknown> | undefined)?.[name];
  return typeof v === "string" ? v : "";
};

const sameCode = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * One mode's portal: its own sessions and cookie path. A successful sign-in redirects as a real portal
 * does: staff to the back office, customers to their invoices.
 */
export function createPortal(deps: PortalDeps, opts: PortalOptions = {}): Portal {
  const { db } = deps;
  const router = express.Router();
  const base = opts.base ?? `/v/${deps.variant}/${deps.mode}`;
  const sessions = createSessions();
  const nav = (req: Request): PortalNav => {
    const user = sessions.get(tokenOf(req));
    return {
      base,
      ...(user ? { user: { username: user.username, role: user.role } } : {}),
      ...(opts.links ? { links: opts.links.map((l) => ({ href: `${base}${l.href}`, label: l.label })) } : {}),
    };
  };
  const send = (res: Response, body: string, status = 200) => {
    res.status(status).type("html").setHeader("cache-control", "no-store").send(body);
  };

  const signedIn = (req: Request, res: Response): SessionUser | undefined => {
    const user = sessions.get(tokenOf(req));
    if (!user) res.redirect(303, `${base}/login`);
    return user;
  };

  router.get("/", async (req, res) => {
    const { rows } = await db.query<{ n: string }>("SELECT count(*) AS n FROM customers WHERE role = 'customer'");
    send(res, homePage(Number(rows[0]?.n ?? 0), nav(req)));
  });

  router.get("/login", (req, res) => {
    const next = req.query["next"];
    send(res, loginPage(nav(req), undefined, typeof next === "string" ? next : ""));
  });

  router.post("/login", async (req, res) => {
    // The fields are named `customer` and `secret`, not username/password: password managers ignore
    // every opt-out and pop up over a field they take for a login.
    const params = [field(req, FIELD_USER), field(req, FIELD_SECRET)];
    traceSql(deps, LOGIN_SQL, params);
    let message: string = MESSAGES.invalid;
    try {
      const { rows } = await db.query<{ id: number; username: string; role: string }>(LOGIN_SQL, params);
      const user = rows[0];
      if (user) {
        setSessionCookie(res, `${base}/`, sessions.create({ id: user.id, username: user.username, role: user.role }));
        const landing = user.role === "admin" ? "admin" : "invoices";
        res.redirect(303, opts.loginNext?.(req, field(req, "next"), landing) ?? landing);
        return;
      }
    } catch (err) {
      traceDbError(deps, err);
      message = MESSAGES.failed;
    }
    send(res, loginPage(nav(req), message, field(req, "next")));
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
      }),
    );
  });

  router.get("/admin", async (req, res) => {
    const user = signedIn(req, res);
    if (!user) return;
    if (user.role !== "admin") {
      res.redirect(303, `${base}/invoices`);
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
        { ...nav(req), user: { username: user.username, role: user.role } },
        { openCount: Number(s.open_count), openTotal: Number(s.open_total), customers: Number(s.customers) },
        customers,
        Number(count[0]?.n ?? 0),
        (opts.officeLinks ?? []).map((l) => ({ href: `${base}${l.href}`, label: l.label })),
      ),
    );
  });

  router.get("/reset", (req, res) => {
    send(res, resetPage(nav(req), { stage: "ask" }));
  });

  router.post("/reset", async (req, res) => {
    const address = field(req, FIELD_ADDRESS).trim();
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || !(FIELD_CODE in body)) {
      // Asking for a code: the answer is the same whether or not the address is registered, and
      // whether or not the cap allowed a new code.
      await db.query(NEW_CODE_SQL, [address, String(randomInt(0, 1_000_000)).padStart(6, "0")]);
      send(res, resetPage(nav(req), { stage: "code", address }));
      return;
    }
    const secret = field(req, FIELD_SECRET);
    if (!secret) {
      send(res, resetPage(nav(req), { stage: "code", address, message: MESSAGES.noSecret }));
      return;
    }
    const { rows } = await db.query<{ id: number; code: string; customer_id: number }>(CHECK_CODE_SQL, [address]);
    const reset = rows[0];
    if (!reset) {
      send(res, resetPage(nav(req), { stage: "code", address, message: MESSAGES.expired }));
      return;
    }
    if (!sameCode(reset.code, field(req, FIELD_CODE).trim())) {
      send(res, resetPage(nav(req), { stage: "code", address, message: MESSAGES.wrongCode }));
      return;
    }
    // Use the code up first, so two requests with the same code change the password only once.
    const used = await db.query("UPDATE password_resets SET used_at = now() WHERE id = $1 AND used_at IS NULL", [reset.id]);
    if (used.rowCount !== 1) {
      send(res, resetPage(nav(req), { stage: "code", address, message: MESSAGES.expired }));
      return;
    }
    await db.query("UPDATE customers SET password_hash = crypt($2, gen_salt('bf', 8)) WHERE id = $1", [reset.customer_id, secret]);
    // A new password ends every session signed in with the old one (this request's, if it had one).
    sessions.destroyUser(reset.customer_id);
    send(res, resetPage(nav(req), { stage: "done" }));
  });

  router.post("/logout", (req, res) => {
    sessions.destroy(tokenOf(req));
    clearSessionCookie(res, `${base}/`);
    res.redirect(303, "login");
  });

  return { router, sessions, base, nav, signedIn, send };
}
