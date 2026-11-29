// The pages of the random-share-link lesson (A02): the portal, whose "My invoices" has a Share button in each
// row, and the public share pages (a02/share.ts). Ordinary, safe code: what each mode decides is where a
// token comes from and what the table keeps of it, which its mode file passes in.
import type { Router } from "express";
import { createPortal } from "../../account.ts";
import { shareAction, shareFeature } from "../../a02/share.ts";
import type { ShareStore, TokenSource } from "../../a02/share.ts";
import type { PortalDeps } from "../index.ts";

export function sharePortal(deps: PortalDeps, next: TokenSource, store: ShareStore): Router {
  const p = createPortal(deps, { invoiceAction: shareAction });
  p.router.use(shareFeature(deps, next, store));
  return p.router;
}
