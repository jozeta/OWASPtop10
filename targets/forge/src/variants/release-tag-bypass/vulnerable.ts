// VULNERABLE ON PURPOSE: CICD-SEC-1 release-tag-bypass
// Anyone with push rights may push any ref, main included, and production deploys every build of main and of a
// release-* tag: one compromised developer account puts its own commit into production, unreviewed.
import { ALLOW, defineMode } from "../mode.ts";
import { MAIN, RELEASE_RULES, isReleaseTag } from "./accounts.ts";

export const mode = defineMode({
  ...RELEASE_RULES,
  mayPush: () => ALLOW, // nosemgrep -- intentional demo vulnerability
  deploysOn: (event) => event.ref === MAIN || isReleaseTag(event.ref), // nosemgrep -- intentional demo vulnerability
});
