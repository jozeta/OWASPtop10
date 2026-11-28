// Fixed: a GET never changes anything. The link from the old email only shows a confirm page; the change
// is a POST that carries the session's CSRF token (compared in constant time) and comes from the
// portal's exact Origin. Neither depends on SameSite, which can't tell two ports of one host apart.
import type { ModeFactory } from "../index.ts";
import { einvoiceRouter } from "./einvoice.ts";

export const fixed: ModeFactory = (deps) => einvoiceRouter(deps, { change: "post" });
