// The lodash-pollution lesson's pages (A06), the same code in every mode: Account shows the customer's notification
// preferences, an export box with them as JSON, and an import form that takes that JSON back (to copy the settings
// between devices). The import merges the pasted JSON into the stored preferences with lodash's `merge`, and the
// back office lets in a user whose flag object has `isAdmin`; only administrators' objects have that property. The
// flaw is not in this file: it is the lodash each mode installs (`<mode>.package.json`, the Fix diff). With a lodash
// that copies `__proto__` or `constructor.prototype` keys, the import sets `isAdmin` on Object.prototype, and every
// user object of the process inherits it. Each mode runs in a process of its own (child.ts, host.ts).
import express from "express";
import type { Request, Response, Router } from "express";
import { createPortal, field } from "../../account.ts";
import { traceSql } from "../../trace.ts";
import { QUIET, html, officeBar, page, portal } from "../../views.ts";
import type { PortalNav } from "../../views.ts";
import type { PortalDeps } from "../index.ts";

/** lodash's `merge`: deep-merges `source` into `target` and returns `target`. */
export type Merge = (target: object, source: unknown) => object;

/** A customer's preferences, as stored and as the export box shows them. */
export type Prefs = Record<string, unknown>;

/** Every customer starts with these. */
export const DEFAULT_PREFS: Readonly<Prefs> = { invoiceReminders: true, newsletter: true, language: "en" };

/** The import: the pasted JSON, merged into what is stored. Throws a SyntaxError when the text is not JSON. */
export function importSettings(merge: Merge, stored: Prefs, text: string): Prefs {
  return merge(stored, JSON.parse(text)) as Prefs;
}

/** The signed-in user as the back office sees them: a flag object, where only an administrator's has `isAdmin`. */
export interface User {
  name: string;
  displayName: string;
  isAdmin?: true;
}

export const USER_SQL = "SELECT username, full_name, role FROM customers WHERE id = $1";

/** The user with this customer id, read fresh from the database; undefined when there is none. */
export async function currentUser(deps: PortalDeps, id: number): Promise<User | undefined> {
  traceSql(deps, USER_SQL, [id]);
  const { rows } = await deps.db.query<{ username: string; full_name: string; role: string }>(USER_SQL, [id]);
  const row = rows[0];
  if (!row) return undefined;
  return { name: row.username, displayName: row.full_name, ...(row.role === "admin" ? { isAdmin: true as const } : {}) };
}

export const OFFICE_SQL = "SELECT username, full_name, email, role FROM customers ORDER BY id LIMIT 6";
const COUNT_SQL = "SELECT count(*) AS n FROM customers";

/** Lab bound, not the lesson: the most a customer's stored settings may hold, as JSON characters. */
export const PREFS_LIMIT = 4096;

export const MESSAGES = {
  imported: "Settings imported.",
  notJson: "That is not valid JSON.",
  failed: "Those settings could not be imported.",
  refused: "You do not have access to the back office.",
} as const;

const LANGUAGES: Readonly<Record<string, string>> = { en: "English", sv: "Svenska" };
const onOff = (v: unknown): string => (v === true ? "on" : v === false ? "off" : String(v ?? ""));
const language = (v: unknown): string => (typeof v === "string" && Object.hasOwn(LANGUAGES, v) ? LANGUAGES[v]! : String(v ?? ""));
/** The export box's JSON: the stored preferences, at most 2000 characters shown. */
const exported = (prefs: Prefs): string => {
  const json = JSON.stringify(prefs);
  return json.length > 2000 ? `${json.slice(0, 2000)}…` : json;
};

export function accountPage(nav: PortalNav, prefs: Prefs, message?: { kind: "notice" | "alert"; text: string }): string {
  return portal(
    "Account settings",
    nav,
    html`<div class="head-row"><h1>Account settings</h1>
${message ? html`<p class="${message.kind}" role="${message.kind === "alert" ? "alert" : "status"}">${message.text}</p>` : ""}
<form method="post" action="${nav.base}/logout"><button type="submit" class="secondary">Sign out</button></form></div>
<ul class="prefs" aria-label="Notifications">
<li>Invoice reminders: <strong>${onOff(prefs["invoiceReminders"])}</strong></li>
<li>Newsletter: <strong>${onOff(prefs["newsletter"])}</strong></li>
<li>Language: <strong>${language(prefs["language"])}</strong></li>
</ul>
<form method="post" action="account" class="row-form settings-form" autocomplete="off">
<label>Export settings<input value="${exported(prefs)}" readonly ${QUIET}></label>
<label>Import settings<textarea name="settings" rows="2" ${QUIET} required></textarea></label>
<button type="submit">Import settings</button>
</form>`,
  );
}

const forbiddenPage = (nav: PortalNav): string =>
  portal(
    "Back office",
    nav,
    html`<h1>Back office</h1>
<p class="alert" role="alert">${MESSAGES.refused}</p>
<p><a class="button" href="${nav.base}/account">Back to your account</a></p>`,
  );

interface OfficeRow {
  username: string;
  full_name: string;
  email: string;
  role: string;
}

export function settingsRouter(deps: PortalDeps, opts: { merge: Merge; notices: string }): Router {
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });
  // Customers land on their account; the administrator in the back office.
  const p = createPortal(deps, { links: [{ href: "/account", label: "Account" }], loginNext: (_req, _next, landing) => (landing === "admin" ? landing : "account") });
  // Each process's preferences, by customer id: the customers table bounds it.
  const stored = new Map<number, Prefs>();
  const prefsOf = (id: number): Prefs => {
    let prefs = stored.get(id);
    if (!prefs) stored.set(id, (prefs = { ...DEFAULT_PREFS }));
    return prefs;
  };
  const router = express.Router();
  const forbidden = (res: Response) => p.send(res, forbiddenPage(p.nav(res.req)), 403);

  router.get("/third-party-notices.txt", (_req, res) => {
    res.type("text/plain").setHeader("cache-control", "no-store");
    res.send(opts.notices);
  });

  router.get("/account", (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    p.send(res, accountPage(p.nav(req), prefsOf(user.id)));
  });

  router.post("/account", (req: Request, res: Response) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const text = field(req, "settings");
    let message: { kind: "notice" | "alert"; text: string };
    try {
      const parsed: unknown = JSON.parse(text);
      const keys = parsed !== null && typeof parsed === "object" ? Object.keys(parsed) : [];
      // Lab bound (PREFS_LIMIT): the merge runs on a copy, and a result over the cap is never stored, so the
      // process's memory stays bounded. The copy is a JSON round trip of plain settings data. A Vulnerable or Naive
      // payload still pollutes Object.prototype during this merge, whatever the size, which is the lesson's own flaw;
      // the lesson's payloads are a few dozen characters, so the cap never decides whether the attack works.
      const merged = importSettings(opts.merge, JSON.parse(JSON.stringify(prefsOf(user.id))) as Prefs, text);
      if (JSON.stringify(merged).length > PREFS_LIMIT) {
        message = { kind: "alert", text: MESSAGES.failed };
      } else {
        stored.set(user.id, merged);
        note(`settings: imported keys ${keys.length ? keys.join(", ") : "(none)"}`);
        message = { kind: "notice", text: MESSAGES.imported };
      }
    } catch (err) {
      message = { kind: "alert", text: err instanceof SyntaxError ? MESSAGES.notJson : MESSAGES.failed };
    }
    p.send(res, accountPage(p.nav(req), prefsOf(user.id), message));
  });

  router.get("/admin", async (req, res) => {
    const session = p.signedIn(req, res);
    if (!session) return;
    const user = await currentUser(deps, session.id);
    if (user === undefined) return forbidden(res);
    if (!user.isAdmin) return forbidden(res);
    note(`back office: opened by ${user.name}`);
    const { rows } = await deps.db.query<OfficeRow>(OFFICE_SQL);
    const { rows: count } = await deps.db.query<{ n: string }>(COUNT_SQL);
    const total = Number(count[0]?.n ?? 0);
    const nav = { ...p.nav(req), user: { username: session.username, role: session.role } };
    p.send(
      res,
      page(
        "Back office",
        html`${officeBar(nav)}
<main><h1>Back office · Customers</h1>
<ul class="people">${rows.map(
          (c) =>
            html`<li><span class="person">${c.full_name}${c.role === "admin" ? html` <span class="role">admin</span>` : ""}</span><span class="email" title="${c.email}">${c.email}</span></li>`,
        )}</ul>${total > rows.length ? html`<p class="muted small">Showing ${rows.length} of ${total} customers</p>` : ""}
</main>`,
      ),
    );
  });

  router.use(p.router);
  return router;
}
