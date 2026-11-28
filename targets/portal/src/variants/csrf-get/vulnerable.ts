// VULNERABLE ON PURPOSE: A01 csrf-get
// The e-invoice address changes on a GET (`account/einvoice?email=…`), the link from the old
// confirmation email. Any page Erik opens while signed in can send that request with an <img>, and his
// SameSite=Lax session cookie goes with it: the attacker's page on another port is the same site.
import type { ModeFactory } from "../index.ts";
import { einvoiceRouter } from "./einvoice.ts";

export const vulnerable: ModeFactory = (deps) => einvoiceRouter(deps, { change: "get" }); // nosemgrep -- intentional demo vulnerability
