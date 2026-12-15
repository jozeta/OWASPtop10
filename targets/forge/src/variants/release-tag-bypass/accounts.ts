// CICD-SEC-1 release-tag-bypass's repository rules, the same in every mode (outside the Fix diff): the status site's
// repository takes one sign-in over HTTP, the developer henrik.dahl with his password (his account is the one the
// attacker has). The release bot is the account inside Nordvik's CI that merges approved pull requests into main and
// tags releases; it never signs in on this face, so no demo can act as it. Production deploys from main and from
// release-* tags; which pushes are allowed, and which builds deploy, is the mode's.
import { sameSecret } from "../mode.ts";
import type { ForgeMode } from "../mode.ts";

export const DEVELOPER = "henrik.dahl";
export const DEVELOPER_PASSWORD = "lingonris-hav-73"; // secret-scan:allow -- Henrik's demo password, in no wordlist
export const RELEASE_BOT = "nordvik-release-bot";
export const MAIN = "refs/heads/main";

/** A release tag: `refs/tags/release-…`, the tags the release job deploys. */
export const isReleaseTag = (ref: string): boolean => ref.startsWith("refs/tags/release-");

export const RELEASE_RULES: Pick<ForgeMode, "authenticate"> = {
  authenticate: (user, secret) => (user === DEVELOPER && sameSecret(secret, DEVELOPER_PASSWORD) ? { name: user, via: "password" } : null),
};
