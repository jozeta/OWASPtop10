// VULNERABLE ON PURPOSE: A07 mfa-step-skipped
// The naive fix checks the code, but only on the pages a sign-in lands on: My invoices and the back
// office. Every other signed-in page (Account, where refunds go, and whatever is added next) still
// takes a session whose code is pending.
import type { ModeFactory } from "../index.ts";
import { twoStepRouter } from "./two-step.ts";

const CODE_PAGES = ["/invoices", "/admin"]; // nosemgrep -- intentional demo vulnerability

export const naive: ModeFactory = (deps) =>
  twoStepRouter(deps, {
    pending: true,
    gate: (u, req) => u.stage === undefined || !CODE_PAGES.includes(req.path), // nosemgrep -- intentional demo vulnerability
  });
