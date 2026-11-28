// VULNERABLE ON PURPOSE: A01 csrf-get
// The naive fix keeps the GET and refuses a request whose Referer is another site's. But a request
// without a Referer goes through: the attacker's <img> with referrerpolicy="no-referrer" sends none.
import type { ModeFactory } from "../index.ts";
import { PORTAL_ORIGIN } from "../../settings.ts";
import { einvoiceRouter } from "./einvoice.ts";

export const naive: ModeFactory = (deps) =>
  einvoiceRouter(deps, {
    change: "get",
    guard: (req) => {
      const r = req.get("referer");
      return r && !r.startsWith(PORTAL_ORIGIN + "/") ? "This request came from another site." : undefined; // nosemgrep -- intentional demo vulnerability
    },
  });
