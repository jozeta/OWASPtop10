import type { Request, Router } from "express";
import { createStorefront } from "../../storefront.ts";
import type { Safe } from "../../views.ts";
import type { ShopDeps } from "../index.ts";

/** How a mode turns the sign-in link's `msg` into the notice above the form: the only place the modes differ besides the CSP. */
export type LoginNotice = (req: Request) => Safe | undefined;

/** `?msg=` as one string, or undefined (absent, or repeated: the query parser makes that an array). */
export const msgOf = (req: Request): string | undefined => (typeof req.query["msg"] === "string" ? req.query["msg"] : undefined);

/**
 * The shop's sign-in page, with the notice a timed-out session is sent back with
 * (`login?msg=…`). Signing in, sessions and the account page are the storefront's safe code; the
 * modes differ only in how the notice is made (`notice`) and the Content-Security-Policy.
 */
export function keyloggerRouter(deps: ShopDeps, notice: LoginNotice, csp?: string): Router {
  const traced: LoginNotice = (req) => {
    const msg = msgOf(req);
    if (msg !== undefined) deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `sign-in notice: ${msg}` });
    return notice(req);
  };
  return createStorefront(deps, { loginNotice: traced, ...(csp ? { csp } : {}) }).router;
}
