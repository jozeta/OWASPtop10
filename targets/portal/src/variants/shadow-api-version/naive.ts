// VULNERABLE ON PURPOSE: API9:2023 shadow-api-version
// The naive fix retires the v1 route it knows about, the invoice as JSON, and forgets its twin: `invoices/<id>/pdf`
// still loads any customer's invoice by the id in the path.
import type { MountV1 } from "./api.ts";

export const mountV1: MountV1 = (api, kit) => {
  // v1 retired: the app 3.x is gone.
  api.get("/api/v1/invoices/:id", kit.gone);
  api.get("/api/v1/invoices/:id/pdf", async (req, res) => {
    if (!kit.user(req, res)) return;
    kit.sendPdf(res, await kit.anyInvoice(req)); // nosemgrep -- intentional demo vulnerability
  });
};
