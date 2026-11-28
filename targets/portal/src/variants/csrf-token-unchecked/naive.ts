// VULNERABLE ON PURPOSE: A01 csrf-token-unchecked
// The naive fix compares the token, but only when the form sends one: a body without a `csrf` field
// skips the comparison. The attacker's second page simply leaves the field out.
import type { ModeFactory } from "../index.ts";
import { SHARING_MESSAGES, sharingRouter } from "./sharing.ts";

export const naive: ModeFactory = (deps) =>
  sharingRouter(deps, (req, _d, u) =>
    "csrf" in req.body && req.body.csrf !== u.csrf ? SHARING_MESSAGES.expired : undefined, // nosemgrep -- intentional demo vulnerability
  );
