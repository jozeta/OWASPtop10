// CICD-SEC-2 stale-contractor-token, fixed: every sign-in checks the account, whichever secret it uses. A disabled
// account's tokens are revoked with it, and every token expires 90 days after it was made, so a token someone forgot
// stops working on its own.
import { defineMode, refuse } from "../mode.ts";
import type { Refuse } from "../mode.ts";
import { SITE_RULES, credentialOf } from "./accounts.ts";
import type { PersonalToken } from "./accounts.ts";

const TOKEN_DAYS = 90;
const DAY_MS = 86_400_000;

/** Why a token may no longer sign in (its account is disabled, or it is too old), or null. */
export function tokenRefusal(token: PersonalToken, now: number): Refuse | null {
  if (token.owner.disabledOn) return refuse("This token was revoked.");
  if (now >= Date.parse(token.createdOn) + TOKEN_DAYS * DAY_MS) return refuse("This token expired.");
  return null;
}

export const mode = defineMode({
  ...SITE_RULES,
  authenticate: (user, secret, ctx) => {
    const found = credentialOf(user, secret, ctx.mode);
    if (!found) return null;
    if (found.via === "token") return tokenRefusal(found.token, Date.now()) ?? { name: found.account.name, via: "token" };
    if (found.account.disabledOn) return refuse("This account is disabled.");
    return { name: found.account.name, via: "password" };
  },
});
