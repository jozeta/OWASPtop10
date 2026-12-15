// VULNERABLE ON PURPOSE: CICD-SEC-2 stale-contractor-token
// Offboarding disabled the account, and the password sign-in checks it. But personal access tokens are a separate
// check that only asks whether the token exists: a disabled account's token still signs in and still pushes.
import { defineMode, refuse } from "../mode.ts";
import { SITE_RULES, credentialOf } from "./accounts.ts";

export const mode = defineMode({
  ...SITE_RULES,
  authenticate: (user, secret, ctx) => {
    const found = credentialOf(user, secret, ctx.mode);
    if (!found) return null;
    if (found.via === "password" && found.account.disabledOn) return refuse("This account is disabled.");
    return { name: found.account.name, via: found.via }; // nosemgrep -- intentional demo vulnerability
  },
});
