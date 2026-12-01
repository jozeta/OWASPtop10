// VULNERABLE ON PURPOSE: A05 cors-reflect-origin
// The account API answers every origin with that origin and credentials, on the preflight and on the answer: any
// page Erik visits can read his account, refund account included, with his own cookie.
import type { ModeFactory } from "../index.ts";
import { accountApiRouter } from "./account-api.ts";

export const vulnerable: ModeFactory = (deps) =>
  accountApiRouter(deps, {
    preflight: (origin) => origin, // nosemgrep -- intentional demo vulnerability
    response: (origin) => origin, // nosemgrep -- intentional demo vulnerability
  });
