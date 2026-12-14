// Fixed: API v1 is retired as a whole. Every path under api/v1, whatever follows it, answers 410 Gone with no data;
// invoices are served only by API v2, which loads an invoice only when it is the signed-in customer's.
import type { MountV1 } from "./api.ts";

export const mountV1: MountV1 = (api, kit) => {
  api.all(["/api/v1", "/api/v1/*splat"], kit.gone);
};
