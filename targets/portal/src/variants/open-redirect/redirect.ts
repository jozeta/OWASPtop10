// The pages of the open-redirect lesson: the portal's own sign-in, which honours `?next=` so a link to
// an invoice survives the sign-in detour. The login page carries `next` in a hidden field (views.ts);
// this file is the plumbing every mode shares: the trace note and the fallback. What `next` may be is
// decided by the mode files, so the diff shows it.
import type { Router } from "express";
import { createPortal } from "../../account.ts";
import type { PortalDeps } from "../index.ts";

/** Where a sign-in goes when the mode refuses `next`: the customer's own invoices. */
const LANDING = "invoices";

/**
 * A mode's check of the form's `next` field: the redirect target it allows, or undefined to land on
 * the invoices. `base` is the mode's base path (`/v/open-redirect/<mode>`).
 */
export type NextCheck = (raw: string, base: string) => string | undefined;

/** One mode's portal, whose sign-in redirects wherever `next` allows (the whole Location header). */
export function redirectRouter(deps: PortalDeps, next: NextCheck): Router {
  const p = createPortal(deps, {
    loginNext: (_req, raw) => {
      const to = next(raw, p.base) ?? LANDING;
      deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `redirect to: ${to}` });
      return to;
    },
  });
  return p.router;
}
