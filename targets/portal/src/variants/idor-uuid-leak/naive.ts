// VULNERABLE ON PURPOSE: A01 idor-uuid-leak
// The naive fix filters on the server, but by a `customer` parameter the widget sends: the client
// still says whose invoices it gets. `customer=2` lists Erik's, with his UUIDs, and the invoice page
// still loads any invoice by its UUID.
import { loadInvoice } from "../../invoice.ts";
import type { ModeFactory } from "../index.ts";
import { OPEN_COLUMNS, listOpen, overviewRouter, widget } from "./overview.ts";

const OPEN_SQL = `SELECT ${OPEN_COLUMNS} FROM invoices WHERE customer_id = $1 AND status <> 'paid' ORDER BY due, id`;

const script = widget(`
  const mine = await getJson("api/invoices?status=open&customer=" + me);
`);

export const naive: ModeFactory = (deps) =>
  overviewRouter(deps, {
    list: (d, req, u) => listOpen(d, OPEN_SQL, [Number(req.query["customer"]) || u.id]), // nosemgrep -- intentional demo vulnerability
    detail: (d, publicId) => loadInvoice(d, { publicId }), // nosemgrep -- intentional demo vulnerability
    script,
  });
