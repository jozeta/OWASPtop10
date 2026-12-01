// The pages of the cors-reflect-origin lesson (A05): a sign-in lands on the Overview, whose account widget
// (`/static/a05/account-widget.js`) reads `api/account`, the signed-in customer's name, city, refund account and open
// invoices. A partner's dashboard reads the same API from its own origin, so every answer under `api/` goes through
// one CORS step: the mode's `CorsPolicy` (in the mode files) says, for the preflight and for the answer itself, which
// origin, if any, the answer names in Access-Control-Allow-Origin, always with credentials. The routes, the query and
// the views are ordinary, safe code (a constant, bound statement; escaped views; the widget writes text only).
import type { NextFunction, Request, Response, Router } from "express";
import { createPortal } from "../../account.ts";
import { traceDbError, traceSql } from "../../trace.ts";
import { Safe, html, portal } from "../../views.ts";
import type { PortalDeps } from "../index.ts";

/** The origins the account API is meant for: the partner dashboard. */
export const TRUSTED = ["https://partners.nordvik.example"];

/**
 * Which origin an answer allows, given the request's Origin (undefined when there is none). `preflight` decides the
 * OPTIONS answer, `response` every other answer. A value is sent as Access-Control-Allow-Origin together with
 * Access-Control-Allow-Credentials: true; undefined sends no CORS header, and the browser keeps the answer from the page.
 */
export type CorsPolicy = {
  preflight: (origin: string | undefined) => string | undefined;
  response: (origin: string | undefined) => string | undefined;
};

export const ACCOUNT_SQL = `SELECT c.username, c.full_name, c.email, c.city, s.refund_iban,
  (SELECT count(*) FROM invoices i WHERE i.customer_id = c.id AND i.status <> 'paid') AS open_invoices
  FROM customers c JOIN customer_settings s ON s.customer_id = c.id WHERE c.id = $1`;

interface AccountRow {
  username: string;
  full_name: string;
  email: string;
  city: string;
  refund_iban: string;
  open_invoices: string | number;
}

/** An Origin as the trace shows it: at most 120 characters. */
const shown = (origin: string): string => (origin.length > 120 ? `${origin.slice(0, 120)}…` : origin);

/** The CORS step every answer under `api/` goes through. */
export function corsStep(deps: PortalDeps, policy: CorsPolicy) {
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });
  return (req: Request, res: Response, next: NextFunction): void => {
    // The answer depends on the Origin, so a cache must keep one copy per Origin.
    res.vary("Origin");
    const origin = req.get("origin");
    const preflight = req.method === "OPTIONS";
    const allowed = preflight ? policy.preflight(origin) : policy.response(origin);
    if (allowed !== undefined) {
      res.setHeader("Access-Control-Allow-Origin", allowed);
      res.setHeader("Access-Control-Allow-Credentials", "true");
    }
    if (origin !== undefined) {
      const what = preflight ? "preflight" : `${req.method} api${req.path}`;
      note(`cors: ${what} from ${shown(origin)} → ${allowed === undefined ? "refused (not on the list)" : preflight ? "allowed" : "allowed with credentials"}`);
    }
    if (!preflight) return next();
    if (allowed !== undefined) {
      res.setHeader("Access-Control-Allow-Methods", "GET");
      res.setHeader("Access-Control-Allow-Headers", "X-Requested-With");
      res.setHeader("Access-Control-Max-Age", "0");
    }
    res.status(204).end();
  };
}

/** The widget's script tag: a constant, so no value is ever interpolated next to it. */
const WIDGET_TAG = new Safe('<script src="/static/a05/account-widget.js" defer></script>');

export function accountApiRouter(deps: PortalDeps, policy: CorsPolicy): Router {
  const p = createPortal(deps, {
    links: [{ href: "/overview", label: "Overview" }],
    // Customers land on the Overview; the admin still lands in the back office.
    loginNext: (_req, _next, landing) => (landing === "admin" ? landing : "overview"),
  });

  p.router.use("/api", corsStep(deps, policy));

  p.router.get("/overview", (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    p.send(
      res,
      portal(
        "Overview",
        p.nav(req),
        html`<div class="head-row"><h1>Welcome back, ${user.username}</h1>
<form method="post" action="${p.base}/logout"><button type="submit" class="secondary">Sign out</button></form></div>
<section class="widget" aria-labelledby="account-heading"><h2 id="account-heading">Your account</h2>
<dl class="facts account-facts" data-account data-api="${p.base}/api/account">
<div><dt>Name</dt><dd data-field="name">…</dd></div>
<div><dt>City</dt><dd data-field="city">…</dd></div>
<div><dt>Refund account</dt><dd data-field="refundAccount">…</dd></div>
<div><dt>Open invoices</dt><dd data-field="openInvoices">…</dd></div>
</dl>
<p class="muted small" data-account-status aria-live="polite"></p></section>
<p class="actions"><a href="${p.base}/invoices">All invoices</a></p>
${WIDGET_TAG}`,
      ),
    );
  });

  p.router.get("/api/account", async (req, res) => {
    res.setHeader("cache-control", "no-store");
    const user = p.admitted(req);
    if (!user) {
      res.status(401).json({ error: "Sign in first." });
      return;
    }
    try {
      traceSql(deps, ACCOUNT_SQL, [user.id]);
      const { rows } = await deps.db.query<AccountRow>(ACCOUNT_SQL, [user.id]);
      const a = rows[0];
      if (!a) {
        res.status(404).json({ error: "No such account." });
        return;
      }
      res.json({ customer: a.username, name: a.full_name, email: a.email, city: a.city, refundAccount: a.refund_iban, openInvoices: Number(a.open_invoices) });
    } catch (err) {
      traceDbError(deps, err);
      // The cause goes to the server's log only; the browser gets the generic message.
      console.error(err);
      res.status(500).json({ error: "Something went wrong. Please try again." });
    }
  });

  return p.router;
}
