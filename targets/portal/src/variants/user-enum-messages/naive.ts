// VULNERABLE ON PURPOSE: A07 user-enum-messages
// The naive fix gives the sign-in one message for every refusal. But "Forgot your password?" still
// answers a stranger's address with "No customer uses …" and a customer's with "We have sent a
// 6-digit code": the same list of customers, from the other form.
import type { ModeFactory } from "../index.ts";
import { enumerationRouter } from "./enumeration.ts";

export const naive: ModeFactory = (deps) =>
  enumerationRouter(deps, {
    resetNotice: (a, known) => (known ? { notice: `We have sent a 6-digit code to ${a}.`, stage: "code" } : { notice: `No customer uses ${a}.`, stage: "ask" }), // nosemgrep -- intentional demo vulnerability
  }).router;
