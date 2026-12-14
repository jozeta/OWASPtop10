// The portal's customer API for the shadow-api-version lesson: the Developers page, API v2 (a customer's own invoices,
// as JSON), and whatever of the retired API v1 the mode mounts (`mountV1`, the mode file). Ordinary, safe code, the
// same in every mode: v2 loads an invoice with `ownInvoice`, every answer under `api/` is JSON (never the portal's HTML
// error page), and the kit hands a mode the pieces it may wire to v1's routes.
import type { NextFunction, Request, RequestHandler, Response, Router } from "express";
import { createPortal } from "../../account.ts";
import { loadInvoice, ownInvoice } from "../../invoice.ts";
import type { InvoiceRow } from "../../invoice.ts";
import type { SessionUser } from "../../session.ts";
import { traceDbError, traceSql } from "../../trace.ts";
import { day, html, portal } from "../../views.ts";
import type { PortalNav } from "../../views.ts";
import type { PortalDeps } from "../index.ts";
import { invoicePdf } from "./pdf.ts";

/** An invoice as the API answers it. */
export interface InvoiceJson {
  id: number;
  number: string;
  customer: string;
  email: string;
  city: string;
  description: string;
  amount_sek: number;
  status: string;
  issued: string;
  due: string;
}

/** The API's view of an invoice row: `customer` is the customer's full name, the dates `YYYY-MM-DD`. */
export function invoiceJson(inv: InvoiceRow): InvoiceJson {
  return {
    id: inv.id,
    number: inv.number,
    customer: inv.full_name,
    email: inv.email,
    city: inv.city,
    description: inv.description,
    amount_sek: inv.amount_sek,
    status: inv.status,
    issued: day(inv.issued),
    due: day(inv.due),
  };
}

/** Every API answer: pretty-printed JSON (one key per line), never cached. */
function sendJson(res: Response, status: number, body: unknown): void {
  res.status(status).type("application/json; charset=utf-8").setHeader("cache-control", "no-store").send(`${JSON.stringify(body, null, 2)}\n`);
}

export const API_ERRORS = {
  signIn: { error: "sign in first" },
  notFound: { error: "invoice not found" },
  gone: { error: "API v1 is retired. Use /api/v2/." },
  noEndpoint: { error: "no such endpoint" },
  failed: { error: "something went wrong" },
} as const;

/** What a mode may wire to API v1's routes. */
export interface V1Kit {
  /** The signed-in customer, or (having answered 401 `sign in first`) undefined. */
  user(req: Request, res: Response): SessionUser | undefined;
  /** The invoice the path's `:id` names (`^\d{1,6}$`, else undefined), whoever it belongs to: no owner check. */
  anyInvoice(req: Request): Promise<InvoiceRow | undefined>;
  /** The invoice as JSON, or 404 `invoice not found`. */
  sendInvoice(res: Response, inv: InvoiceRow | undefined): void;
  /** The invoice as a PDF, or 404 `invoice not found`. */
  sendPdf(res: Response, inv: InvoiceRow | undefined): void;
  /** 410 Gone: v1 is retired. It reads nothing and answers no data. */
  gone: RequestHandler;
}

/** A mode's API v1: the routes it mounts on the lesson's router, built from the kit. */
export type MountV1 = (api: Router, kit: V1Kit) => void;

/** An invoice id as the API's paths carry it; anything else names no invoice. */
const ID = /^\d{1,6}$/;

const OWN_LIST_SQL = `SELECT invoices.id, public_id, number, description, amount_sek, status, issued, due, customer_id, full_name, city, email
  FROM invoices JOIN customers ON customers.id = invoices.customer_id
  WHERE customer_id = $1 ORDER BY invoices.id LIMIT 50`;

const developersPage = (nav: PortalNav): string =>
  portal(
    "Developers",
    nav,
    html`<h1>Nordvik Customer API</h1>
<p class="muted">Read your invoices from your own tools. Every endpoint answers JSON and is signed in with your portal session.</p>
<table>
<thead><tr><th scope="col">Endpoint</th><th scope="col">Returns</th><th scope="col">Access</th></tr></thead>
<tbody>
<tr><td><code>GET /api/v2/invoices</code></td><td>Your invoices</td><td>Signed in with your portal session</td></tr>
<tr><td><code>GET /api/v2/invoices/{id}</code></td><td>One of your invoices</td><td>Signed in with your portal session</td></tr>
</tbody>
</table>
<h2 class="section">Changes</h2>
<p>March 2021: API v2 replaces API v1, which the Nordvik app 3.x used.</p>`,
  );

export function apiRouter(deps: PortalDeps, mountV1: MountV1): Router {
  const p = createPortal(deps, { links: [{ href: "/developers", label: "Developers" }] });

  const user = (req: Request, res: Response): SessionUser | undefined => {
    const u = p.admitted(req);
    if (!u) sendJson(res, 401, API_ERRORS.signIn);
    return u;
  };
  const idOf = (req: Request): number | undefined => {
    const id = req.params["id"];
    return typeof id === "string" && ID.test(id) ? Number(id) : undefined;
  };
  const kit: V1Kit = {
    user,
    async anyInvoice(req) {
      const id = idOf(req);
      return id === undefined ? undefined : loadInvoice(deps, { id });
    },
    sendInvoice(res, inv) {
      if (!inv) return sendJson(res, 404, API_ERRORS.notFound);
      sendJson(res, 200, invoiceJson(inv));
    },
    sendPdf(res, inv) {
      if (!inv) return sendJson(res, 404, API_ERRORS.notFound);
      res
        .status(200)
        .type("application/pdf")
        .setHeader("cache-control", "no-store")
        .setHeader("content-disposition", `inline; filename="${inv.number.replace(/[^\w.-]/g, "_")}.pdf"`)
        .send(invoicePdf(inv));
    },
    gone: (_req, res) => sendJson(res, 410, API_ERRORS.gone),
  };

  p.router.get("/developers", (req, res) => p.send(res, developersPage(p.nav(req))));

  p.router.get("/api/v2/invoices", async (req, res) => {
    const u = user(req, res);
    if (!u) return;
    traceSql(deps, OWN_LIST_SQL, [u.id]);
    try {
      const { rows } = await deps.db.query<InvoiceRow>(OWN_LIST_SQL, [u.id]);
      sendJson(res, 200, { invoices: rows.map(invoiceJson) });
    } catch (err) {
      traceDbError(deps, err);
      throw err;
    }
  });

  p.router.get("/api/v2/invoices/:id", async (req, res) => {
    const u = user(req, res);
    if (!u) return;
    const id = idOf(req);
    kit.sendInvoice(res, id === undefined ? undefined : await ownInvoice(deps, { id }, u.id));
  });

  mountV1(p.router, kit);

  // Anything else under api/ is a JSON 404, and an error on an API route a JSON 500, never the portal's HTML pages.
  p.router.all(["/api", "/api/*splat"], (_req, res) => sendJson(res, 404, API_ERRORS.noEndpoint));
  p.router.use("/api", (err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    sendJson(res, 500, API_ERRORS.failed);
  });
  return p.router;
}
