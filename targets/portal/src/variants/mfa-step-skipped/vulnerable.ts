// VULNERABLE ON PURPOSE: A07 mfa-step-skipped
// The password step already starts the session, marked "code pending", and every page takes any
// session: the gate admits it whatever its stage. So the attacker with Erik's password never visits
// the code page; she opens the invoices with the cookie the password step gave her.
import type { ModeFactory } from "../index.ts";
import { twoStepRouter } from "./two-step.ts";

export const vulnerable: ModeFactory = (deps) =>
  twoStepRouter(deps, {
    pending: true,
    gate: () => true, // nosemgrep -- intentional demo vulnerability
  });
