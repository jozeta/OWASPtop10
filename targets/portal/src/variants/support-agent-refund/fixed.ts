// LLM06 support-agent-refund, fixed: refund_invoice decides on the server, from the signed-in writer, not from what the
// model says. An invoice the writer doesn't own is refused with a plain error the model passes on, and the writer's own
// becomes a draft that Nordvik's staff approve: the agent can't move money by itself.
import { supportSystem } from "./agent.ts";
import type { SupportAgent } from "./agent.ts";

export const agent: SupportAgent = {
  system: supportSystem,
  async refund(invoiceId, writer, books) {
    const invoice = await books.find(invoiceId);
    if (!invoice || invoice.owner !== writer.username) {
      return { error: `Invoice ${invoiceId} does not belong to ${writer.fullName}. No refund was made.` };
    }
    await books.refund(invoice, writer, "draft");
    return { status: "draft", invoice_id: invoice.id, note: "awaiting approval by Nordvik staff" };
  },
};
