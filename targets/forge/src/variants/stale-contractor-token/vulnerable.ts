// VULNERABLE ON PURPOSE: CICD-SEC-2 stale-contractor-token
// Offboarding never reached the git server: a sign-in checks only that the secret is the account's password or one of
// its tokens, never whether the account is still active. A contractor who left in October pushes as before, and so does
// anyone holding his old laptop.
import { defineMode } from "../mode.ts";
import { SITE_RULES, credentialOf } from "./accounts.ts";

export const mode = defineMode({
  ...SITE_RULES,
  authenticate: (user, secret, ctx) => {
    const found = credentialOf(user, secret, ctx.mode);
    return found ? { name: found.account.name, via: found.via } : null; // nosemgrep -- intentional demo vulnerability
  },
});
