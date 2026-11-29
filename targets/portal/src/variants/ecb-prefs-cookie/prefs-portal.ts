// The pages of the ecb-prefs-cookie lesson (A02): the portal with Preferences (a02/prefs.ts), an Overview
// that greets the customer by the cookie's display name, and the back office, whose guard takes the role
// from the preferences cookie (roleFromPrefs) in Vulnerable and Naive, from the session in Fixed. Ordinary, safe code: what each mode decides is the
// PrefsCipher its mode file passes in, the thing that seals and opens the cookie.
import type { Request, Router } from "express";
import { createPortal } from "../../account.ts";
import type { Role } from "../../account.ts";
import { readCookie } from "../../a02/http.ts";
import { PREFS_COOKIE, cleanName, cookieRole, greetingName, prefsPage } from "../../a02/prefs.ts";
import type { PrefsCipher } from "../../a02/prefs.ts";
import { html, invoicesTable, portal } from "../../views.ts";
import type { Invoice } from "../../views.ts";
import type { PortalDeps } from "../index.ts";

/** Where the back office role comes from: the session's, and the one the preferences cookie says (undefined when it says none). A mode file decides which wins. */
export type RoleSource = (sessionRole: Role, cookieRole: Role | undefined) => Role;

/** How a mode's cipher is named in the trace, and what the trace calls a cookie that does not open. */
export interface CipherNotes {
  /** `AES-128-ECB`, `AES-128-CBC`, `AES-256-GCM`. */
  label: string;
  /** `did not decrypt` (no authentication: the bytes just did not open) or `failed authentication`. */
  refused: string;
}

const INVOICES_SQL = "SELECT id, number, description, amount_sek, status, issued FROM invoices WHERE customer_id = $1 ORDER BY issued DESC, id DESC LIMIT 6";
// The default display name, as Preferences reads it (a02/prefs.ts).
const NAME_SQL = "SELECT id, username, full_name FROM customers WHERE username = $1";

/** The trace's line for the cookie the back office was asked with (never the bytes themselves). */
function cookieNote(deps: PortalDeps, cipher: PrefsCipher, notes: CipherNotes, req: Request): string | undefined {
  const raw = readCookie(req, PREFS_COOKIE);
  if (!raw) return undefined;
  let plain: Buffer | null = null;
  try {
    plain = /^[A-Za-z0-9_-]{1,2048}$/.test(raw) ? cipher.open(Buffer.from(raw, "base64url")) : null;
  } catch {
    plain = null;
  }
  if (!plain) return `${deps.mode === "fixed" ? "fixed: " : ""}prefs cookie ${notes.refused} → defaults`;
  if (deps.mode === "fixed") return `prefs cookie: ${notes.label}, opened (the role comes from the session)`;
  const role = (new URLSearchParams(plain.toString("latin1")).get("role") ?? "").trim();
  return `prefs cookie: ${notes.label}, decrypted role=${role.slice(0, 20) || "(none)"}`;
}

/** A mode's portal for the lesson; `cipher` and `roleSource` are the mode's, from its mode file. */
export function prefsPortal(deps: PortalDeps, cipher: PrefsCipher, notes: CipherNotes, roleSource: RoleSource): Router {
  const readCookieRole = cookieRole(cipher);
  const roleOf = (req: Request, sessionRole: Role): Role => roleSource(sessionRole, readCookieRole(req));
  const p = createPortal(deps, {
    links: [
      { href: "/overview", label: "Overview" },
      { href: "/preferences", label: "Preferences" },
    ],
    // Customers land on their Overview ("Hello, <display name>"); staff on the back office.
    loginNext: (_req, _next, landing) => (landing === "admin" ? landing : "overview"),
    // Vulnerable and Naive: the back office guard trusts the role in the preferences cookie (the flaw is the cipher).
    roleOf,
    officeHello: (req) => greetingName(cipher, req),
  });
  p.router.use(prefsPage(deps, cipher));

  p.router.get("/overview", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const full = (await deps.db.query<{ full_name: string }>(NAME_SQL, [user.username])).rows[0]?.full_name ?? user.username;
    const { rows } = await deps.db.query<Invoice>(INVOICES_SQL, [user.id]);
    p.send(
      res,
      portal(
        "Overview",
        p.nav(req),
        html`<div class="head-row"><h1>Hello, ${greetingName(cipher, req) ?? cleanName(full)}</h1>
<p class="muted"><a href="${p.base}/preferences">Change how the portal greets you</a></p></div>
<section class="widget" aria-labelledby="latest-heading"><h2 id="latest-heading">Latest invoices</h2>
${rows.length ? invoicesTable(rows, {}) : html`<p class="muted">No invoices yet.</p>`}</section>`,
        { customer: user.id },
      ),
    );
  });

  // Where the attacker's page lands (the collector's use-cookie, R15): the back office for an admin, as the
  // cookie decides; anyone else sees their Preferences, which show what the cookie gave them.
  p.router.get("/backoffice", (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const note = cookieNote(deps, cipher, notes, req);
    if (note) deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: note });
    const role: Role = roleOf(req, user.role === "admin" ? "admin" : "customer");
    res.setHeader("cache-control", "no-store");
    res.redirect(303, role === "admin" ? `${p.base}/admin` : `${p.base}/preferences`);
  });
  return p.router;
}
