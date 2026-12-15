// VULNERABLE ON PURPOSE: CICD-SEC-1 release-tag-bypass
// main is protected: only the release bot, which merges approved pull requests, may change it. But tags are not, and
// production still deploys every release-* tag: a developer tags their own unreviewed commit and it ships.
import { ALLOW, defineMode, refuse } from "../mode.ts";
import { MAIN, RELEASE_BOT, RELEASE_RULES, isReleaseTag } from "./accounts.ts";

export const mode = defineMode({
  ...RELEASE_RULES,
  mayPush: (actor, update) => (update.ref === MAIN && actor.name !== RELEASE_BOT ? refuse("main requires an approved pull request") : ALLOW), // nosemgrep -- intentional demo vulnerability
  deploysOn: (event) => event.ref === MAIN || isReleaseTag(event.ref), // nosemgrep -- intentional demo vulnerability
});
