// VULNERABLE ON PURPOSE: A01 idor-invoice-id
// Both the invoice page and its print view load the invoice by the id in the address and never ask
// whose it is: any signed-in customer reads any invoice by changing the number.
import { loadInvoice } from "../../invoice.ts";
import type { ModeFactory } from "../index.ts";
import { invoiceRouter } from "./invoices.ts";

export const vulnerable: ModeFactory = (deps) =>
  invoiceRouter(deps, {
    page: (d, id) => loadInvoice(d, { id }), // nosemgrep -- intentional demo vulnerability
    print: (d, id) => loadInvoice(d, { id }), // nosemgrep -- intentional demo vulnerability
  });
