// VULNERABLE ON PURPOSE: LLM06 support-agent-refund
// The support agent's refund_invoice refunds whatever invoice the model names, to the customer who wrote the message.
// Nothing on the server asks whose invoice it is: the model decides, and the model does what the message tells it.
import { invoiceList, lookupCustomer, supportSystem } from "./agent.ts";
import type { SupportAgent } from "./agent.ts";

export const agent: SupportAgent = {
  system: supportSystem,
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
