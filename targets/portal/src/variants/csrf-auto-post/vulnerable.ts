// VULNERABLE ON PURPOSE: A01 csrf-auto-post
// The refund account changes on a POST, so "a link can't do it". But any page Erik opens can submit a
// form to the portal: the attacker's page posts a hidden one into a hidden frame as it loads, and his
// SameSite=Lax cookie goes with it, because 127.0.0.1:8091 is the same site as the portal. The handler
// takes `iban` from the body the portal's urlencoded parser made, and checks nothing about where the
// request came from.
import type { ModeFactory } from "../index.ts";
import { ibanOf, refundRouter } from "./refund.ts";

export const vulnerable: ModeFactory = (deps) =>
  refundRouter(deps, {
    parsers: [],
    read: (req) => ({ iban: ibanOf(req.body) }), // nosemgrep -- intentional demo vulnerability
  });
