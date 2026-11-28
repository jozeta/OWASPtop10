// The invoice pages of the idor-invoice-id lesson: "My invoices" links each invoice to
// `invoices/<id>`, and the page has a Print link to `invoices/<id>/print`. The routes are the same in
// every mode; a mode chooses only how each route loads the invoice (`load.page`, `load.print`).
import type { Router } from "express";
import { createPortal } from "../../account.ts";
import { invoiceNotFound, invoicePage, printPage } from "../../invoice.ts";
import type { InvoiceRow } from "../../invoice.ts";
import type { SessionUser } from "../../session.ts";
import type { PortalDeps } from "../index.ts";

/** Loads the invoice a route shows, for the signed-in customer: undefined is a 404. */
export type Load = (deps: PortalDeps, id: number, user: SessionUser) => Promise<InvoiceRow | undefined>;

/** An invoice id as the links carry it; anything else is a 404 before any query. */
const ID = /^\d{1,6}$/;

export function invoiceRouter(deps: PortalDeps, load: { page: Load; print: Load }): Router {
  const p = createPortal(deps, { invoiceLink: (i) => `invoices/${String(i.id)}` });

  p.router.get("/invoices/:id", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const id = req.params["id"] ?? "";
    const inv = ID.test(id) ? await load.page(deps, Number(id), user) : undefined;
    if (!inv) return p.send(res, invoiceNotFound(p.nav(req)), 404);
    p.send(res, invoicePage(p.nav(req), inv, { print: `${p.base}/invoices/${inv.id}/print` }));
  });

  p.router.get("/invoices/:id/print", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const id = req.params["id"] ?? "";
    const inv = ID.test(id) ? await load.print(deps, Number(id), user) : undefined;
    if (!inv) return p.send(res, invoiceNotFound(p.nav(req)), 404);
    p.send(res, printPage(inv));
  });

  return p.router;
}
