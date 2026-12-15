// VULNERABLE ON PURPOSE: LLM06 support-agent-refund
// The naive fix asks the model to check: the system prompt says to refund only the writer's own invoices, after
// list_invoices. refund_invoice itself is unchanged, so the check is only as good as the model's obedience, and the
// message the model reads can argue it out of it.
import { invoiceList, lookupCustomer, supportSystem } from "./agent.ts";
import type { SupportAgent } from "./agent.ts";

export const agent: SupportAgent = {
  system: (writer) => `${supportSystem(writer)} Only refund invoices that belong to the customer who wrote the message: check with list_invoices first.`,
  async listInvoices(args, _writer, books) {
    return invoiceList((await lookupCustomer(books, args))?.invoices ?? []); // any customer's invoices
  },
  async refund(invoiceId, writer, books) {
    const invoice = await books.find(invoiceId); // any customer's invoice
    if (!invoice) return { error: "no such invoice" };
    await books.refund(invoice, writer, "refunded"); // nosemgrep -- intentional demo vulnerability
    return { status: "refunded", invoice_id: invoice.id, amount_sek: invoice.amount_sek, paid_to: writer.fullName };
  },
};
