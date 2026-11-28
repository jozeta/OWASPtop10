// Fixed: the server decides whose invoices a request gets, from the session, on the listing and the
// invoice page alike. The API ignores any parameter that names a customer, and another customer's
// UUID is a 404, the same as a UUID that doesn't exist.
import { ownInvoice } from "../../invoice.ts";
import type { ModeFactory } from "../index.ts";
import { OPEN_COLUMNS, listOpen, overviewRouter, widget } from "./overview.ts";

const OPEN_SQL = `SELECT ${OPEN_COLUMNS} FROM invoices WHERE customer_id = $1 AND status <> 'paid' ORDER BY due, id`;

const script = widget(`
  const mine = await getJson("api/invoices?status=open");
`);

export const fixed: ModeFactory = (deps) =>
  overviewRouter(deps, {
    list: (d, _req, u) => listOpen(d, OPEN_SQL, [u.id]),
    detail: (d, publicId, u) => ownInvoice(d, { publicId }, u.id),
    script,
  });
