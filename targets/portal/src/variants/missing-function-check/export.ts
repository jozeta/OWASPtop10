// The pages of the missing-function-check lesson: the back office's "Customer export"
// (`admin/customers/export`, every customer with their open amount, and "Download CSV",
// `admin/customers/export.csv`), and `menu.js`, the portal's menu script, which "My invoices" loads.
// The menu lists each entry with the roles that see it and adds those of the signed-in role to the
// header, with textContent. The routes are the same in every mode; a mode chooses who may open the
// export (`allow`), the menu (`menu`) and what of it a user's menu.js lists (`served`).
import type { Request, Response, Router } from "express";
import { createPortal } from "../../account.ts";
import type { SessionUser } from "../../session.ts";
import { tokenOf } from "../../session.ts";
import { html, officeBar, page, portal, sek } from "../../views.ts";
import { run } from "../horizontal-password/password.ts";
import type { PortalDeps } from "../index.ts";
import { OFFICE_MESSAGES } from "../vertical-admin-api/office.ts";

/** One entry of the portal's menu: a path under the mode's base, its label and the roles that see it. */
export interface MenuEntry {
  href: string;
  label: string;
  roles: string[];
}

export interface ExportMode {
  /** Whether this request may open the export (the page and the CSV alike); `user` is the session's, if any. */
  allow: (req: Request, user: SessionUser | undefined) => boolean;
  /** The menu, as menu.js lists it. The back office links its admin entries too. */
  menu: MenuEntry[];
  /** What of the menu a user's menu.js lists (no session: `undefined`). */
  served: (menu: MenuEntry[], user: SessionUser | undefined) => MenuEntry[];
}

/** The back office's export, as the vulnerable menu lists it. */
export const EXPORT_ENTRY: MenuEntry = { href: "admin/customers/export", label: "Export customers", roles: ["admin"] };

const entry = (e: MenuEntry): string =>
  `{ href: ${JSON.stringify(e.href)}, label: ${JSON.stringify(e.label)}, roles: [${e.roles.map((r) => JSON.stringify(r)).join(", ")}] }`;

/**
 * menu.js for a list of entries: it adds the entries whose roles include the page's role
 * (`<main data-role>`) to the header's nav, before the account link, with DOM methods and textContent only.
 */
export const menuScript = (entries: MenuEntry[]): string => `// Nordvik customer portal: the menu.
(() => {
  const MENU = [${entries.length ? `\n${entries.map((e) => `    ${entry(e)},\n`).join("")}  ` : ""}];
  const main = document.querySelector("main[data-role]");
  const nav = document.querySelector('nav[aria-label="Portal"]');
  if (!main || !nav) return;
  const role = main.dataset.role;
  const account = nav.lastElementChild;
  for (const item of MENU) {
    if (!item.roles.includes(role)) continue;
    const a = document.createElement("a");
    a.href = item.href;
    a.textContent = item.label;
    nav.insertBefore(a, account);
  }
})();
`;

const EXPORT_SQL = `SELECT c.username, c.full_name, c.email, c.city,
       COALESCE(sum(i.amount_sek) FILTER (WHERE i.status <> 'paid'), 0) AS open_sek
  FROM customers c LEFT JOIN invoices i ON i.customer_id = c.id
 GROUP BY c.id ORDER BY c.id`;

interface ExportRow {
  username: string;
  full_name: string;
  email: string;
  city: string;
  /** A bigint sum: node-postgres reads it as a string. */
  open_sek: string;
}

/** A CSV field, quoted; a value a spreadsheet would read as a formula gets a leading apostrophe. */
const csvField = (v: string): string => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;

export function exportRouter(deps: PortalDeps, mode: ExportMode): Router {
  const officeLinks = mode.menu.filter((e) => e.roles.includes("admin")).map((e) => ({ href: `/${e.href}`, label: e.label }));
  const p = createPortal(deps, { invoicesScript: "menu.js", officeLinks });

  /** The session's user, if this request may open the export; otherwise it has sent the sign-in redirect or the 403 page. */
  const allowed = (req: Request, res: Response): SessionUser | undefined => {
    const user = p.sessions.get(tokenOf(req));
    const ok = mode.allow(req, user);
    const who = user ? `${user.username} (${user.role})` : "no session";
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `function check: ${req.method} ${req.url}: ${who} → ${ok ? "allowed" : "refused"}` });
    // Every mode's check needs a session; without one the answer is the sign-in page, as on any portal page.
    if (!user) {
      res.redirect(303, `${p.base}/login`);
      return undefined;
    }
    if (ok) return user;
    const nav = { ...p.nav(req), user: { username: user.username, role: user.role } };
    p.send(res, portal("No access", nav, html`<h1>No access</h1><p class="alert" role="alert">${OFFICE_MESSAGES.forbidden}</p><p><a class="button" href="${p.base}/invoices">Back to my invoices</a></p>`), 403);
    return undefined;
  };

  p.router.get("/menu.js", (req, res) => {
    const user = p.sessions.get(tokenOf(req));
    res.type("text/javascript").setHeader("cache-control", "no-store").send(menuScript(mode.served(mode.menu, user)));
  });

  p.router.get("/admin/customers/export", async (req, res) => {
    const user = allowed(req, res);
    if (!user) return;
    const nav = { ...p.nav(req), user: { username: user.username, role: user.role } };
    let rows: ExportRow[];
    try {
      rows = await run<ExportRow>(deps, EXPORT_SQL, []);
    } catch {
      p.send(res, portal("Customer export", nav, html`<h1>Customer export</h1><p class="alert" role="alert">${OFFICE_MESSAGES.failed}</p>`), 500);
      return;
    }
    // The CSV link keeps the page's query string, so whatever opened the page also opens the file.
    const query = req.originalUrl.includes("?") ? req.originalUrl.slice(req.originalUrl.indexOf("?")) : "";
    p.send(
      res,
      page(
        "Customer export",
        html`${officeBar(nav, officeLinks.map((l) => ({ href: `${p.base}${l.href}`, label: l.label })))}
<main><div class="head-row"><h1>Customer export</h1><a class="button" href="export.csv${query}" download>Download CSV</a></div>
<table class="export">
<thead><tr><th scope="col">Username</th><th scope="col">Name</th><th scope="col">Email</th><th scope="col">City</th><th scope="col" class="num">Open</th></tr></thead>
<tbody>${rows.map(
          (r) =>
            html`<tr><td class="nowrap">${r.username}</td><td class="cell-clip" title="${r.full_name}">${r.full_name}</td><td class="cell-clip" title="${r.email}">${r.email}</td><td class="cell-clip">${r.city}</td><td class="num">${sek(Number(r.open_sek))}</td></tr>`,
        )}</tbody>
</table>
<p class="muted small">${rows.length} customers</p>
</main>`,
      ),
    );
  });

  p.router.get("/admin/customers/export.csv", async (req, res) => {
    const user = allowed(req, res);
    if (!user) return;
    let rows: ExportRow[];
    try {
      rows = await run<ExportRow>(deps, EXPORT_SQL, []);
    } catch {
      res.status(500).type("text/plain").setHeader("cache-control", "no-store").send(OFFICE_MESSAGES.failed);
      return;
    }
    const lines = ["username,full_name,email,city,open_sek", ...rows.map((r) => [r.username, r.full_name, r.email, r.city].map(csvField).join(",") + `,${Number(r.open_sek)}`)];
    res
      .status(200)
      .type("text/csv")
      .setHeader("cache-control", "no-store")
      .setHeader("content-disposition", 'attachment; filename="nordvik-customers.csv"')
      .send(lines.join("\r\n") + "\r\n");
  });

  return p.router;
}
