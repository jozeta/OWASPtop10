// Fixed: one loader that takes the session's customer, used by every route that shows an invoice.
// Another customer's invoice is not found, with the same 404 as an invoice that doesn't exist.
import { ownInvoice } from "../../invoice.ts";
import type { ModeFactory } from "../index.ts";
import { invoiceRouter } from "./invoices.ts";
import type { Load } from "./invoices.ts";

const ownedBySession: Load = (d, id, u) => ownInvoice(d, { id }, u.id);

export const fixed: ModeFactory = (deps) =>
  invoiceRouter(deps, {
    page: ownedBySession,
    print: ownedBySession,
  });
