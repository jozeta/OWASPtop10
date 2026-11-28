// Fixed: the link carries a code, never text. The page shows only messages it wrote itself, encoded
// by the `html` tag, and a strict Content-Security-Policy backs it up (no inline script or handler,
// no requests to other origins).
import type { ModeFactory } from "../index.ts";
import { strictCsp } from "../../csp.ts";
import { html, presenterOrigin } from "../../views.ts";
import { keyloggerRouter, msgOf } from "./notice.ts";

const NOTICES: Record<string, string> = { expired: "Your session has expired. Please sign in again." };

export const fixed: ModeFactory = (deps) =>
  keyloggerRouter(
    deps,
    (req) => {
      const msg = msgOf(req);
      return msg !== undefined && Object.hasOwn(NOTICES, msg) ? html`${NOTICES[msg]}` : undefined;
    },
    strictCsp(presenterOrigin),
  );
