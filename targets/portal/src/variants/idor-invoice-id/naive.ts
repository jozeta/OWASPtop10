// VULNERABLE ON PURPOSE: A01 idor-invoice-id
// The naive fix adds the owner check to the invoice page only. The Print view still loads the
// invoice by id alone, so `invoices/<id>/print` shows anyone's invoice.
import { loadInvoice, ownInvoice } from "../../invoice.ts";
import type { ModeFactory } from "../index.ts";
import { invoiceRouter } from "./invoices.ts";

export const naive: ModeFactory = (deps) =>
  invoiceRouter(deps, {
    page: (d, id, u) => ownInvoice(d, { id }, u.id),
    print: (d, id) => loadInvoice(d, { id }), // nosemgrep -- intentional demo vulnerability
  });
