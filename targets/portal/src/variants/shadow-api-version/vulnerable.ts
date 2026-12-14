// VULNERABLE ON PURPOSE: API9:2023 shadow-api-version
// API v2 replaced v1 in March 2021, but v1's invoice routes are still mounted beside it. They load an invoice by the
// id in the path and never ask whose it is: any signed-in customer reads any customer's invoice, as JSON or a PDF.
import type { MountV1 } from "./api.ts";

export const mountV1: MountV1 = (api, kit) => {
  // The Nordvik app 3.x still calls these.
  api.get("/api/v1/invoices/:id", async (req, res) => {
    if (!kit.user(req, res)) return;
    kit.sendInvoice(res, await kit.anyInvoice(req)); // nosemgrep -- intentional demo vulnerability
  });
  api.get("/api/v1/invoices/:id/pdf", async (req, res) => {
    if (!kit.user(req, res)) return;
    kit.sendPdf(res, await kit.anyInvoice(req)); // nosemgrep -- intentional demo vulnerability
  });
};
