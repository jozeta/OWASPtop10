// The pages of the csrf-token-unchecked lesson: Account → Sharing lets a customer give someone (their
// accountant, say) access to their invoices, and "Shared with you" shows the invoices others share. The
// Sharing form carries the session's CSRF token in every mode. This file is the plumbing every mode
// shares: the pages, the username lookup and the INSERT, all with bound parameters. What a mode decides
// is whether the request may go ahead: its `CheckToken`, in the mode file, so the diff shows it.
import type { Request, Response } from "express";
import type { Router } from "express";
import { createPortal } from "../../account.ts";
import type { SessionUser } from "../../session.ts";
import { accountPage, loadSettings } from "../../settings.ts";
import { INVOICES_SHOWN, QUIET, html, invoicesTable, portal } from "../../views.ts";
import type { Invoice, PortalNav } from "../../views.ts";
import { run } from "../horizontal-password/password.ts";
import type { PortalDeps } from "../index.ts";

/** Whether a signed-in customer's Sharing request may go ahead: undefined, or the refusal's message (a 403). */
export type CheckToken = (req: Request, deps: PortalDeps, user: SessionUser) => string | undefined;

export const SHARING_MESSAGES = {
  expired: "Your session has expired. Reload the page and try again.",
  foreign: "This request did not come from the portal.",
  unknown: "No customer has that username.",
  self: "That is your own account.",
  failed: "Something went wrong. Please try again.",
} as const;

export const FIELD_USERNAME = "username";
export const FIELD_CSRF = "csrf";

/** Only customers can be given access (not the back office's accounts). */
const CUSTOMER_SQL = "SELECT id FROM customers WHERE username = $1 AND role = 'customer'";
const INSERT_SQL = "INSERT INTO delegates (owner_id, delegate_id) VALUES ($1, $2) ON CONFLICT DO NOTHING";
const OWNERS_SQL = `SELECT c.id, c.full_name, (SELECT count(*) FROM invoices i WHERE i.customer_id = c.id) AS invoices
  FROM delegates d JOIN customers c ON c.id = d.owner_id
 WHERE d.delegate_id = $1 ORDER BY d.created_at, c.username`;
// The owner is checked through `delegates` again, so the list can only ever show what was shared.
const SHARED_INVOICES_SQL = `SELECT i.number, i.description, i.amount_sek, i.status, i.issued
  FROM invoices i JOIN delegates d ON d.owner_id = i.customer_id
 WHERE d.delegate_id = $1 AND d.owner_id = $2
 ORDER BY i.issued DESC, i.id DESC LIMIT ${INVOICES_SHOWN}`;

/** A form field of a POST body, as a string ("" when missing or not a string). */
export const field = (req: Request, name: string): string => {
  const v = (req.body as Record<string, unknown> | undefined)?.[name];
  return typeof v === "string" ? v : "";
};

const plural = (n: number) => `${n} ${n === 1 ? "invoice" : "invoices"}`;

/**
 * The Sharing page: who can see this customer's invoices, and the form to add someone, with the
 * session's token. An error page (`message`) has no form, so it never carries the token: a refused
 * request may have come from another site's frame.
 */
function sharingPage(nav: PortalNav, user: SessionUser, delegates: string[], message?: string): string {
  return portal(
    "Sharing",
    nav,
    html`<h1>Sharing</h1>
${message ? html`<p class="alert" role="alert">${message}</p>` : html`<p class="muted">Let someone, your accountant for example, see your latest invoices under Shared with you.</p>`}
<section class="setting" aria-label="Sharing"><p>People who can see your invoices: ${delegates.length ? delegates.join(", ") : "nobody"}.</p>
${
  message
    ? html`<p><a href="${nav.base}/account/sharing">Back to Sharing</a></p>`
    : html`<form method="post" action="${nav.base}/account/sharing" class="row-form" autocomplete="off">
<input type="hidden" name="${FIELD_CSRF}" value="${user.csrf}">
<label>Username<input name="${FIELD_USERNAME}" ${QUIET} required maxlength="64"></label>
<button type="submit">Share</button>
</form>`
}</section>`,
  );
}

/** One mode's portal with Account → Sharing and "Shared with you"; `check` is the mode's CSRF decision. */
export function sharingRouter(deps: PortalDeps, check: CheckToken): Router {
  const p = createPortal(deps, {
    links: [
      { href: "/account", label: "Account" },
      { href: "/shared", label: "Shared with you" },
    ],
  });
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });

  const refuse = async (req: Request, res: Response, user: SessionUser, status: number, message: string): Promise<void> => {
    const s = await loadSettings(deps, user.id);
    p.send(res, sharingPage(p.nav(req), user, s.delegates, message), status);
  };

  p.router.get("/account", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const s = await loadSettings(deps, user.id);
    p.send(res, accountPage(p.nav(req), s, { sharing: html`<p class="small"><a href="${p.base}/account/sharing">Manage sharing</a></p>` }));
  });

  p.router.get("/account/sharing", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const s = await loadSettings(deps, user.id);
    p.send(res, sharingPage(p.nav(req), user, s.delegates));
  });

  p.router.post("/account/sharing", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    // A POST with no form body reads as an empty form.
    req.body ??= {};
    const refusal = check(req, deps, user);
    note(`csrf field: ${FIELD_CSRF in (req.body as object) ? "sent" : "missing"} → ${refusal ? "refused" : "accepted"}`);
    if (refusal) return refuse(req, res, user, 403, refusal);
    try {
      const [delegate] = await run<{ id: number }>(deps, CUSTOMER_SQL, [field(req, FIELD_USERNAME)]);
      if (!delegate) return await refuse(req, res, user, 400, SHARING_MESSAGES.unknown);
      if (delegate.id === user.id) return await refuse(req, res, user, 400, SHARING_MESSAGES.self);
      await run(deps, INSERT_SQL, [user.id, delegate.id]);
    } catch {
      return refuse(req, res, user, 500, SHARING_MESSAGES.failed);
    }
    res.redirect(303, `${p.base}/account/sharing`);
  });

  p.router.get("/shared", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const { rows: owners } = await deps.db.query<{ id: number; full_name: string; invoices: string }>(OWNERS_SQL, [user.id]);
    const lists = await Promise.all(owners.map((o) => deps.db.query<Invoice>(SHARED_INVOICES_SQL, [user.id, o.id])));
    p.send(
      res,
      portal(
        "Shared with you",
        p.nav(req),
        html`<h1>Shared with you</h1>
${
  owners.length
    ? owners.map((o, i) => html`<h2 class="owner">${o.full_name} shares ${plural(Number(o.invoices))} with you</h2>
${invoicesTable(lists[i]!.rows, {})}${Number(o.invoices) > INVOICES_SHOWN ? html`<p class="muted small">Latest ${INVOICES_SHOWN} of ${plural(Number(o.invoices))}</p>` : ""}`)
    : html`<p class="muted">Nobody shares their invoices with you yet.</p>`
}`,
      ),
    );
  });

  return p.router;
}
