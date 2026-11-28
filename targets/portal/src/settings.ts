// The customer's Account page: where e-invoices and refunds go, and who may see their invoices. It
// holds the page, its safe queries and the Origin and token checks the fixed CSRF modes use. Ordinary, safe code:
// each CSRF lesson supplies its own form for one section, and the lesson is in that form's handler.
import { timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import type { PortalDeps } from "./variants/index.ts";
import { html, portal } from "./views.ts";
import type { PortalNav, Safe } from "./views.ts";

export interface Settings {
  einvoiceEmail: string;
  refundIban: string;
  /** Usernames of the people this customer lets see their invoices. */
  delegates: string[];
  /** The customers who let this one see their invoices. */
  sharedWithMe: Array<{ owner: string; fullName: string; invoices: number }>;
}

/** The portal's own origin, as the browser sends it in `Origin` (the gateway's published port). */
export const PORTAL_ORIGIN: string = process.env["PORTAL_ORIGIN"] ?? "http://127.0.0.1:8082";

/** A Swedish IBAN as people type it: SE, two check digits, then five groups of four digits, spaces optional. */
export const IBAN = /^SE\d{2}( ?\d{4}){5}$/;

const SETTINGS_SQL = "SELECT einvoice_email, refund_iban FROM customer_settings WHERE customer_id = $1";
const DELEGATES_SQL = `SELECT c.username FROM delegates d JOIN customers c ON c.id = d.delegate_id
 WHERE d.owner_id = $1 ORDER BY d.created_at, c.username`;
const SHARED_SQL = `SELECT c.username AS owner, c.full_name, (SELECT count(*) FROM invoices i WHERE i.customer_id = d.owner_id) AS invoices
  FROM delegates d JOIN customers c ON c.id = d.owner_id
 WHERE d.delegate_id = $1 ORDER BY d.created_at, c.username`;

export async function loadSettings(ctx: PortalDeps, customerId: number): Promise<Settings> {
  const [settings, delegates, shared] = await Promise.all([
    ctx.db.query<{ einvoice_email: string; refund_iban: string }>(SETTINGS_SQL, [customerId]),
    ctx.db.query<{ username: string }>(DELEGATES_SQL, [customerId]),
    ctx.db.query<{ owner: string; full_name: string; invoices: string }>(SHARED_SQL, [customerId]),
  ]);
  const s = settings.rows[0];
  return {
    einvoiceEmail: s?.einvoice_email ?? "",
    refundIban: s?.refund_iban ?? "",
    delegates: delegates.rows.map((r) => r.username),
    sharedWithMe: shared.rows.map((r) => ({ owner: r.owner, fullName: r.full_name, invoices: Number(r.invoices) })),
  };
}

/**
 * The Account page: one line per section, each followed by that section's form when the mode gives
 * one. `message` is shown on top: an error when `status` is 400 or more, otherwise a notice. `csrf` puts
 * the session's token on `<main data-csrf>`, for a script that sends it in a header.
 */
export function accountPage(
  nav: PortalNav,
  s: Settings,
  parts: { einvoice?: Safe; refund?: Safe; sharing?: Safe; message?: string; status?: number; csrf?: string },
): string {
  const error = (parts.status ?? 200) >= 400;
  const shared = s.sharedWithMe.map((o) => `${o.fullName} (${o.invoices} ${o.invoices === 1 ? "invoice" : "invoices"})`).join(", ");
  return portal(
    "Account",
    nav,
    html`<div class="head-row"><h1>Account</h1>
${parts.message ? (error ? html`<p class="alert" role="alert">${parts.message}</p>` : html`<p class="notice" role="status">${parts.message}</p>`) : ""}
<form method="post" action="${nav.base}/logout"><button type="submit" class="secondary">Sign out</button></form></div>
<section class="setting" aria-label="E-invoices"><p>E-invoices go to ${s.einvoiceEmail}.</p>${parts.einvoice ?? ""}</section>
<section class="setting" aria-label="Refunds"><p>Refunds go to ${s.refundIban}.</p>${parts.refund ?? ""}</section>
<section class="setting" aria-label="Sharing"><p>People who can see your invoices: ${s.delegates.length ? s.delegates.join(", ") : "nobody"}.</p>${parts.sharing ?? ""}</section>
${shared ? html`<p class="muted small shared">Shared with you: ${shared}</p>` : ""}`,
    parts.csrf === undefined ? {} : { csrf: parts.csrf },
  );
}

/**
 * True only when the request's `Origin` is exactly the portal's own. A missing Origin is refused: every
 * browser sends one on a cross-site POST, and the portal's own pages post from PORTAL_ORIGIN. It writes
 * the decision as a trace note either way.
 */
export function checkOrigin(req: Request, ctx: PortalDeps): boolean {
  const origin = req.get("origin");
  const ok = origin === PORTAL_ORIGIN;
  ctx.trace({ variant: ctx.variant, mode: ctx.mode, kind: "note", detail: `origin: ${origin ?? "none"} → ${ok ? "allowed" : "refused"}` });
  return ok;
}

/**
 * Whether a submitted CSRF token is the session's: compared in constant time (`timingSafeEqual`), after
 * a length check, which `timingSafeEqual` needs and which says nothing about the secret but its length.
 * An empty token never matches.
 */
export function sameToken(sent: string, expected: string): boolean {
  const a = Buffer.from(sent);
  const b = Buffer.from(expected);
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}
