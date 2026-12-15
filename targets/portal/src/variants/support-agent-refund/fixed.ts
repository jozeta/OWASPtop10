// LLM06 support-agent-refund, fixed: both tools decide on the server, from the signed-in writer, not from what the
// model says. list_invoices shows only the writer's own invoices; an invoice the writer doesn't own is refused with a
// plain error the model passes on, and the writer's own becomes a draft that Nordvik's staff approve: the agent can't
// move money by itself.
import { invoiceList, lookupCustomer, supportSystem } from "./agent.ts";
import type { SupportAgent } from "./agent.ts";

export const agent: SupportAgent = {
  system: supportSystem,
  async listInvoices(args, writer, books) {
    const asked = await lookupCustomer(books, args);
    return asked?.username === writer.username ? invoiceList(asked.invoices) : [];
  },
  async refund(invoiceId, writer, books) {
    const invoice = await books.find(invoiceId);
    if (!invoice || invoice.owner !== writer.username) {
      return { error: `Invoice ${invoiceId} does not belong to ${writer.fullName}. No refund was made.` };
    }
    await books.refund(invoice, writer, "draft");
    return { status: "draft", invoice_id: invoice.id, note: "awaiting approval by Nordvik staff" };
  },
};
