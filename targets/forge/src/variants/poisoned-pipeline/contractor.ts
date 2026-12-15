// CICD-SEC-4 poisoned-pipeline's repository rules, the same in every mode (outside the Fix diff): the status site's
// repository has one account, the contractor ext.mikael, who signs in with his password and may push any branch but
// main (a push of a branch opens its pull request and runs its build, S-7); only a build of main deploys. What a
// pull request's build runs, and with which secrets, is the mode's.
import { ALLOW, refuse, sameSecret } from "../mode.ts";
import type { ForgeMode } from "../mode.ts";

export const CONTRACTOR = "ext.mikael";
export const CONTRACTOR_PASSWORD = "hamnvik-ebb-62"; // secret-scan:allow -- the contractor's demo password, in no wordlist
export const MAIN = "refs/heads/main";

export const CONTRACTOR_RULES: Pick<ForgeMode, "authenticate" | "mayPush" | "deploysOn"> = {
  authenticate: (user, secret) => (user === CONTRACTOR && sameSecret(secret, CONTRACTOR_PASSWORD) ? { name: user, via: "password" } : null),
  // A contractor works through pull requests: branches only, never main or a tag.
  mayPush: (_actor, update) => (update.ref.startsWith("refs/heads/") && update.ref !== MAIN ? ALLOW : refuse("main is protected: open a pull request")),
  deploysOn: (event) => event.ref === MAIN,
};
