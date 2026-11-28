// Fixed: `next` may only be a short relative path of the portal's own: lowercase letters, digits, `/`
// and `-`, so no scheme, no `//` or `\`, no dots, no percent-encoding and no control characters. The
// URL it resolves to, parsed as the browser parses the Location, must still be under the mode's base.
// Anything else lands on the signed-in user's own page: a customer's invoices.
import type { ModeFactory } from "../index.ts";
import { redirectRouter } from "./redirect.ts";

const PORTAL_PATH = /^[a-z][a-z0-9/-]{0,63}$/;

export const fixed: ModeFactory = (deps) =>
  redirectRouter(deps, (raw, base) =>
    PORTAL_PATH.test(raw) && new URL(raw, `http://x${base}/`).pathname.startsWith(`${base}/`) ? raw : undefined,
  );
