// The pages of the clickjacking lesson (A05): a customer asks another to see their invoices, and the request waits on
// the owner's Sharing requests page (`account/sharing/requests`) and as a card at the top of the Overview, each with
// Decline and Accept. Accepting adds the requester under the owner's Sharing and the owner's invoices under the
// requester's Shared with you. Both forms carry the session's CSRF token, and an answer without it is refused.
//
// This file is the plumbing every mode shares: the pages, the bound queries and the views, all ordinary, safe code.
// What a mode decides is whether a page may be shown in another site's frame: its `FrameAncestors`, in the mode file,
// which the first middleware of the mode's router turns into the `frame-ancestors` header on every answer.
import express from "express";
import type { NextFunction, Request, Response, Router } from "express";
import { createPortal, field, scopeOf } from "../../account.ts";
import type { SessionUser } from "../../session.ts";
import { sameToken } from "../../settings.ts";
import { traceDbError, traceSql } from "../../trace.ts";
import { INVOICES_SHOWN, html, invoicesTable, portal } from "../../views.ts";
import type { Invoice, PortalNav } from "../../views.ts";
import type { PortalDeps } from "../index.ts";

/**
 * Who may show a page of this mode in a frame, given its path under the mode (`/account/sharing/requests`,
 * `/overview`) and `own`, the site's allowed ancestor (the presenter's origin, which stands in for the site itself):
 * the `frame-ancestors` value, or undefined for no header at all.
 */
export type FrameAncestors = (path: string, own: string) => string | undefined;

/** The site's own allowed ancestor: the presenter frames the portal in its Victim pane (R10). */
const OWN = process.env["PRESENTER_ORIGIN"] ?? "http://127.0.0.1:8080";

/** The pages whose framing the trace reports: the two with an Accept button. */
const ACCEPT_PAGES = new Set(["/account/sharing/requests", "/overview"]);

export const MESSAGES = {
  expired: "Your session has expired. Reload the page and try again.",
  failed: "Something went wrong. Please try again.",
} as const;

const FIELD_CSRF = "csrf";

/** The owner's oldest pending request in this mode, with the requester's name. */
export const PENDING_SQL = `SELECT r.id, c.full_name FROM a05_share_requests r JOIN customers c ON c.id = r.requester_id
 WHERE r.scope = $1 AND r.owner_id = $2 AND r.status = 'pending' ORDER BY r.id LIMIT 1`;
/** Accepts the owner's own pending request and adds its requester as a delegate, in one statement; returns who asked. */
export const ACCEPT_SQL = `WITH accepted AS (
  UPDATE a05_share_requests SET status = 'accepted'
   WHERE id = $1 AND scope = $2 AND owner_id = $3 AND status = 'pending' RETURNING requester_id),
added AS (
  INSERT INTO a05_delegates (scope, owner_id, delegate_id) SELECT $2, $3, requester_id FROM accepted ON CONFLICT DO NOTHING)
SELECT c.username FROM accepted a JOIN customers c ON c.id = a.requester_id`;
export const DECLINE_SQL = `UPDATE a05_share_requests SET status = 'declined'
 WHERE id = $1 AND scope = $2 AND owner_id = $3 AND status = 'pending'`;
const DELEGATES_SQL = `SELECT c.full_name FROM a05_delegates d JOIN customers c ON c.id = d.delegate_id
 WHERE d.scope = $1 AND d.owner_id = $2 ORDER BY c.full_name`;
const OWNERS_SQL = `SELECT c.id, c.full_name, (SELECT count(*) FROM invoices i WHERE i.customer_id = c.id) AS invoices
  FROM a05_delegates d JOIN customers c ON c.id = d.owner_id
 WHERE d.scope = $1 AND d.delegate_id = $2 ORDER BY c.full_name`;
// The owner is checked through a05_delegates again, so the list can only ever show what was shared in this mode.
const SHARED_INVOICES_SQL = `SELECT i.number, i.description, i.amount_sek, i.status, i.issued
  FROM invoices i JOIN a05_delegates d ON d.owner_id = i.customer_id
 WHERE d.scope = $1 AND d.delegate_id = $2 AND d.owner_id = $3
 ORDER BY i.issued DESC, i.id DESC LIMIT ${INVOICES_SHOWN}`;
export const COUNTS_SQL = "SELECT count(*) AS n, count(*) FILTER (WHERE status <> 'paid') AS open FROM invoices WHERE customer_id = $1";

interface Pending {
  id: number;
  full_name: string;
}

const plural = (n: number) => `${n} ${n === 1 ? "invoice" : "invoices"}`;

/**
 * A pending request with its Decline and Accept forms, each with the session's token. `where` names the forms
 * (`request-accept`, `overview-accept`) and where they post (under `account/sharing/requests` or `overview/requests`).
 */
function requestCard(nav: PortalNav, user: SessionUser, request: Pending, where: "request" | "overview") {
  const at = `${nav.base}/${where === "request" ? "account/sharing/requests" : "overview/requests"}/${request.id}`;
  const text = `${request.full_name} asks to see your invoices.`;
  return html`<section class="share-request" aria-label="Sharing request">
${where === "request" ? html`<h1 class="share-request-text">${text}</h1>` : html`<p class="share-request-text">${text}</p>`}
<form id="${where}-decline" method="post" action="${at}/decline" autocomplete="off">
<input type="hidden" name="${FIELD_CSRF}" value="${user.csrf}">
<button type="submit" class="secondary">Decline</button>
</form>
<form id="${where}-accept" method="post" action="${at}/accept" autocomplete="off">
<input type="hidden" name="${FIELD_CSRF}" value="${user.csrf}">
<button type="submit">Accept</button>
</form>
</section>`;
}

/** One mode's portal with the sharing request pages; `frameAncestors` is the mode's framing decision. */
export function clickjackingRouter(deps: PortalDeps, frameAncestors: FrameAncestors): Router {
  const scope = scopeOf(deps);
  const p = createPortal(deps, {
    links: [
      { href: "/overview", label: "Overview" },
      { href: "/account/sharing", label: "Sharing" },
      { href: "/shared", label: "Shared with you" },
    ],
    // Customers land on the Overview; the admin still lands in the back office.
    loginNext: (_req, _next, landing) => (landing === "admin" ? landing : "overview"),
  });
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });
  const router = express.Router();

  // Every answer of the mode, the portal's own routes, its 404 and errors included, gets the mode's header and only it.
  router.use((req, res, next) => {
    res.removeHeader("Content-Security-Policy");
    const ancestors = frameAncestors(req.path, OWN);
    if (ancestors !== undefined) res.setHeader("Content-Security-Policy", `frame-ancestors ${ancestors}`);
    if (req.method === "GET" && ACCEPT_PAGES.has(req.path)) note(`framing: ${ancestors === undefined ? "no " : ""}frame-ancestors on ${req.path}`);
    next();
  });

  const query = async <T extends object>(sql: string, params: unknown[]): Promise<T[]> => {
    traceSql(deps, sql, params);
    try {
      return (await deps.db.query<T>(sql, params)).rows;
    } catch (err) {
      traceDbError(deps, err);
      throw err;
    }
  };
  const pending = async (user: SessionUser) => (await query<Pending>(PENDING_SQL, [scope, user.id]))[0];
  const refuse = (req: Request, res: Response, status: number, message: string) =>
    p.send(res, portal("Sharing", p.nav(req), html`<h1>Sharing</h1><p class="alert" role="alert">${message}</p><p><a href="${p.base}/account/sharing">Back to Sharing</a></p>`), status);

  router.get("/overview", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const [request, [counts]] = await Promise.all([pending(user), query<{ n: string; open: string }>(COUNTS_SQL, [user.id])]);
    const n = Number(counts?.n ?? 0);
    const open = Number(counts?.open ?? 0);
    p.send(
      res,
      portal(
        "Overview",
        p.nav(req),
        html`${request ? requestCard(p.nav(req), user, request, "overview") : ""}
<div class="head-row"><h1>Welcome back, ${user.username}</h1>
<form method="post" action="${p.base}/logout"><button type="submit" class="secondary">Sign out</button></form></div>
<p>You have ${plural(n)}, ${open} open. <a href="${p.base}/invoices">All invoices</a></p>`,
      ),
    );
  });

  router.get("/account/sharing/requests", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const request = await pending(user);
    p.send(
      res,
      portal(
        "Sharing requests",
        p.nav(req),
        request
          ? html`${requestCard(p.nav(req), user, request, "request")}
<p class="muted">Accepting lets them see your latest invoices under Shared with you.</p>`
          : html`<h1>Sharing requests</h1>
<p class="notice" role="status">No sharing requests are waiting.</p>
<p><a href="${p.base}/account/sharing">Who can see your invoices</a></p>`,
      ),
    );
  });

  /** Accept or decline, from either page; back to that page. Only with this session's own token. */
  const answer = (decision: "accept" | "decline", back: "account/sharing/requests" | "overview") => async (req: Request, res: Response, next: NextFunction) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    req.body ??= {};
    if (!sameToken(field(req, FIELD_CSRF), user.csrf)) return refuse(req, res, 403, MESSAGES.expired);
    const id = String(req.params["id"] ?? "");
    // Nine digits at most: every id fits Postgres's integer, so a longer one is the portal's 404, not a database error.
    if (!/^\d{1,9}$/.test(id)) return next();
    try {
      if (decision === "accept") {
        const [requester] = await query<{ username: string }>(ACCEPT_SQL, [id, scope, user.id]);
        if (requester) deps.trace({ variant: deps.variant, mode: deps.mode, kind: "session", detail: `sharing: ${user.username} accepted ${requester.username}` });
      } else {
        await query(DECLINE_SQL, [id, scope, user.id]);
      }
    } catch {
      return refuse(req, res, 500, MESSAGES.failed);
    }
    res.redirect(303, `${p.base}/${back}`);
  };
  router.post("/account/sharing/requests/:id/accept", answer("accept", "account/sharing/requests"));
  router.post("/account/sharing/requests/:id/decline", answer("decline", "account/sharing/requests"));
  router.post("/overview/requests/:id/accept", answer("accept", "overview"));
  router.post("/overview/requests/:id/decline", answer("decline", "overview"));

  router.get("/account/sharing", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const [delegates, request] = await Promise.all([query<{ full_name: string }>(DELEGATES_SQL, [scope, user.id]), pending(user)]);
    p.send(
      res,
      portal(
        "Sharing",
        p.nav(req),
        html`<h1>Sharing</h1>
<section class="setting" aria-label="Sharing"><p>${delegates.length ? `${delegates.map((d) => d.full_name).join(", ")} can see your invoices.` : "Nobody else can see your invoices."}</p></section>
${request ? html`<p class="small"><a href="${p.base}/account/sharing/requests">${request.full_name} asks to see your invoices</a></p>` : ""}`,
      ),
    );
  });

  router.get("/shared", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const owners = await query<{ id: number; full_name: string; invoices: string }>(OWNERS_SQL, [scope, user.id]);
    const lists = await Promise.all(owners.map((o) => query<Invoice>(SHARED_INVOICES_SQL, [scope, user.id, o.id])));
    p.send(
      res,
      portal(
        "Shared with you",
        p.nav(req),
        html`<h1>Shared with you</h1>
${
  owners.length
    ? owners.map((o, i) => html`<p class="owner">Shared with you: ${o.full_name}, ${plural(Number(o.invoices))}</p>
${invoicesTable(lists[i]!, {})}`)
    : html`<p class="muted">Nobody shares their invoices with you yet.</p>`
}`,
      ),
    );
  });

  router.use(p.router);

  // An error any route above did not answer: the portal's own error page, with the mode's header still on it.
  // (A failed query was traced where it ran.) Express recognises an error handler by its four parameters.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  router.use((_err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    refuse(req, res, 500, MESSAGES.failed);
  });

  return router;
}
