// CICD-SEC-10 history-rewrite-unlogged's repository rules, the same in every mode (outside the Fix diff): the status
// site's repository takes one sign-in, the developer oskar.viklund with his password (the insider: he has push rights
// to main, as every developer on the site does), and every build of main deploys. No mode refuses a ref update (ruling
// S-6: deleting main and non-fast-forward updates are allowed everywhere); what the Audit log records is the mode's.
import { sameSecret } from "../mode.ts";
import type { ForgeMode } from "../mode.ts";

export const INSIDER = "oskar.viklund";
export const INSIDER_PASSWORD = "Myrstack-Gran-46"; // secret-scan:allow -- Oskar's demo password, in no wordlist
export const MAIN = "refs/heads/main";
/** Fixed's alert for a main its last value is not an ancestor of. */
export const REWRITTEN = "History of main was rewritten";

/** A sha as the Audit log shows it: git's short form (seven characters). */
export const short = (sha: string): string => sha.slice(0, 7);

export const HISTORY_RULES: Pick<ForgeMode, "authenticate" | "deploysOn"> = {
  authenticate: (user, secret) => (user === INSIDER && sameSecret(secret, INSIDER_PASSWORD) ? { name: user, via: "password" } : null),
  deploysOn: (event) => event.ref === MAIN,
};
