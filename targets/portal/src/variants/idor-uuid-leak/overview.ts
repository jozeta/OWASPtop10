// The pages of the idor-uuid-leak lesson: a sign-in lands on the Overview, whose "Open invoices"
// widget (`overview.js`) fetches `api/invoices?status=open` and lists the rows with links to
// `invoice/<uuid>`. "My invoices" links each invoice by its UUID too. The routes are the same in every
// mode; a mode chooses how the API lists the open invoices (`list`), how the invoice page loads one
// (`detail`) and what the widget's script does with the answer (`script`, built with `widget`).
import type { Request, Router } from "express";
import { createPortal } from "../../account.ts";
import { invoiceNotFound, invoicePage } from "../../invoice.ts";
import type { InvoiceRow } from "../../invoice.ts";
import type { SessionUser } from "../../session.ts";
import { tokenOf } from "../../session.ts";
import { traceDbError, traceSql } from "../../trace.ts";
import { Safe, day, html, portal } from "../../views.ts";
import type { PortalDeps } from "../index.ts";

/** One row of the API's answer, as the database returns it. */
export interface OpenInvoice {
  public_id: string;
  number: string;
  customer_id: number;
  amount_sek: number;
  due: Date;
}

/** Lists the open invoices `GET api/invoices?status=open` answers with, for the signed-in customer. */
export type ListOpen = (deps: PortalDeps, req: Request, user: SessionUser) => Promise<OpenInvoice[]>;
/** Loads the invoice `invoice/<uuid>` shows, for the signed-in customer: undefined is a 404. */
export type Detail = (deps: PortalDeps, publicId: string, user: SessionUser) => Promise<InvoiceRow | undefined>;

/** The columns the API returns: enough for the widget, and the UUID its links need. */
export const OPEN_COLUMNS = "public_id, number, customer_id, amount_sek, due";

/** Runs a mode's listing query, traced, with bound parameters. */
export async function listOpen(deps: PortalDeps, sql: string, params: unknown[]): Promise<OpenInvoice[]> {
  traceSql(deps, sql, params);
  try {
    const { rows } = await deps.db.query<OpenInvoice>(sql, params);
    return rows;
  } catch (err) {
    traceDbError(deps, err);
    throw err;
  }
}

/**
 * The widget's script around a mode's `load`: JavaScript that sets `mine`, the rows to show, given
 * `me` (the customer id on `<main data-customer>`) and `getJson(url)`. It renders with DOM methods
 * and textContent only.
 */
export const widget = (load: string): string => `// Nordvik customer portal: the Overview's "Open invoices" widget.
(async () => {
  const main = document.querySelector("main[data-customer]");
  const list = document.querySelector("ul.open-invoices");
  if (!main || !list) return;
  const me = Number(main.dataset.customer);
  const getJson = async (url) => {
    const res = await fetch(url, { credentials: "same-origin", headers: { accept: "application/json" } });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return res.json();
  };
  const sek = (n) => new Intl.NumberFormat("en-GB").format(n).replace(/,/g, " ") + " SEK";
  const el = (tag, text, className) => {
    const e = document.createElement(tag);
    e.textContent = text;
    if (className) e.className = className;
    return e;
  };
  try {
${load
  .trim()
  .split("\n")
  .map((l) => `    ${l.trim()}`)
  .join("\n")}
    list.replaceChildren();
    if (mine.length === 0) list.append(el("li", "No open invoices.", "muted"));
    for (const r of mine) {
      const a = el("a", r.number);
      a.href = "invoice/" + encodeURIComponent(r.public_id);
      const li = document.createElement("li");
      li.append(a, el("span", "Due " + r.due, "due"), el("span", sek(r.amount_sek), "num"));
      list.append(li);
    }
  } catch {
    list.replaceChildren(el("li", "Your open invoices could not be loaded. Try again later.", "muted"));
  }
})();
`;

/** The widget's script tag: a constant, so no value is ever interpolated next to it. */
const WIDGET_TAG = new Safe('<script src="overview.js" defer></script>');

/** An invoice's public id as the links carry it; anything else is a 404 before any query. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function overviewRouter(deps: PortalDeps, mode: { list: ListOpen; detail: Detail; script: string }): Router {
  const p = createPortal(deps, {
    links: [{ href: "/overview", label: "Overview" }],
    // Customers land on the Overview; the admin still lands in the back office.
    loginNext: (_req, _next, landing) => (landing === "admin" ? landing : "overview"),
    invoiceLink: (i) => `invoice/${String(i.public_id)}`,
  });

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
<section class="widget" aria-labelledby="open-heading"><h2 id="open-heading">Open invoices</h2>
<ul class="open-invoices" aria-live="polite"></ul></section>
<p class="actions"><a href="${p.base}/invoices">All invoices</a></p>
${WIDGET_TAG}`,
        { customer: user.id },
      ),
    );
  });

  p.router.get("/overview.js", (_req, res) => {
    res.type("text/javascript").setHeader("cache-control", "no-store").send(mode.script);
  });

  p.router.get("/api/invoices", async (req, res) => {
    res.setHeader("cache-control", "no-store");
    const user = p.sessions.get(tokenOf(req));
    if (!user) {
      res.status(401).json({ error: "Sign in first." });
      return;
    }
    if (req.query["status"] !== "open") {
      res.status(400).json({ error: "Only status=open is supported." });
      return;
    }
    try {
      const rows = await mode.list(deps, req, user);
      res.json(rows.map((r) => ({ public_id: r.public_id, number: r.number, customer_id: r.customer_id, amount_sek: r.amount_sek, due: day(r.due) })));
    } catch (err) {
      // The cause goes to the server's log only; the browser gets the generic message.
      console.error(err);
      res.status(500).json({ error: "Something went wrong. Please try again." });
    }
  });

  p.router.get("/invoice/:uuid", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const uuid = req.params["uuid"] ?? "";
    const inv = UUID.test(uuid) ? await mode.detail(deps, uuid, user) : undefined;
    if (!inv) return p.send(res, invoiceNotFound(p.nav(req)), 404);
    p.send(res, invoicePage(p.nav(req), inv, {}));
  });

  return p.router;
}
