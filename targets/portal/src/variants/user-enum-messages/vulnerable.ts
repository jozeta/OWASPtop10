// VULNERABLE ON PURPOSE: A07 user-enum-messages
// The sign-in says why it refused: "No customer with that username." for a stranger, "Wrong password
// for that customer." for a customer. "Forgot your password?" does the same for addresses. Anyone
// with a list of names can sort it into customers and strangers, and then guess passwords only for
// the customers.
import type { ModeFactory } from "../index.ts";
import { enumerationRouter } from "./enumeration.ts";

export const vulnerable: ModeFactory = (deps) =>
  enumerationRouter(deps, {
    signIn: async (_req, _res, kit) => {
      if (!(await kit.lookup())) return kit.refuse("No customer with that username."); // nosemgrep -- intentional demo vulnerability
      const user = await kit.check();
      if (!user) return kit.refuse("Wrong password for that customer."); // nosemgrep -- intentional demo vulnerability
      kit.start(user);
      kit.land(user);
    },
    resetNotice: (a, known) => (known ? { notice: `We have sent a 6-digit code to ${a}.`, stage: "code" } : { notice: `No customer uses ${a}.`, stage: "ask" }), // nosemgrep -- intentional demo vulnerability
  }).router;
