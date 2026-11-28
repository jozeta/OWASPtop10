// VULNERABLE ON PURPOSE: A01 idor-uuid-leak
// The invoice API returns every customer's open invoices, UUIDs included, and the Overview's widget
// keeps the signed-in customer's rows in the browser. The invoice page then loads any invoice by its
// UUID, never asking whose it is: an unguessable id, leaked by the listing, opens anyone's invoice.
import { loadInvoice } from "../../invoice.ts";
import type { ModeFactory } from "../index.ts";
import { OPEN_COLUMNS, listOpen, overviewRouter, widget } from "./overview.ts";

const OPEN_SQL = `SELECT ${OPEN_COLUMNS} FROM invoices WHERE status <> 'paid' ORDER BY due, id`;

const script = widget(`
  const rows = await getJson("api/invoices?status=open");
  const mine = rows.filter((r) => r.customer_id === me);
`);

export const vulnerable: ModeFactory = (deps) =>
  overviewRouter(deps, {
    list: (d) => listOpen(d, OPEN_SQL, []), // nosemgrep -- intentional demo vulnerability
    detail: (d, publicId) => loadInvoice(d, { publicId }), // nosemgrep -- intentional demo vulnerability
    script,
  });
