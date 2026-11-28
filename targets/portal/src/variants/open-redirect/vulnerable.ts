// VULNERABLE ON PURPOSE: A01 open-redirect
// The sign-in sends the customer wherever the form's `next` field says: any URL, on any site. The
// attacker mails Erik a real portal link whose `next` is her look-alike sign-in page. He signs in on
// the real portal and lands on hers, "Your session timed out", and types his password again.
import type { ModeFactory } from "../index.ts";
import { redirectRouter } from "./redirect.ts";

export const vulnerable: ModeFactory = (deps) =>
  redirectRouter(deps, (raw) => raw || undefined); // nosemgrep -- intentional demo vulnerability
