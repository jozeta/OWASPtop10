// VULNERABLE ON PURPOSE: A01 csrf-token-unchecked
// The Sharing form carries the session's CSRF token, but nothing ever compares it: the check lets every
// request through. The attacker copies the form from her own account, token and all, and her page
// submits it with Erik's SameSite=Lax cookie (127.0.0.1:8091 is the same site as the portal). The
// portal adds her to the people who can see his invoices.
import type { ModeFactory } from "../index.ts";
import { sharingRouter } from "./sharing.ts";

export const vulnerable: ModeFactory = (deps) =>
  sharingRouter(deps, () => undefined); // nosemgrep -- intentional demo vulnerability
