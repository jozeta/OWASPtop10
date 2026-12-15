// CICD-SEC-1 release-tag-bypass, fixed: every path to production is protected. main changes only through the release
// bot's merge of an approved pull request, release-* tags are the release bot's alone, and, as a second layer, a
// deploy happens only for a commit reachable from main, so not even a release tag can ship a commit that skipped review.
import { ALLOW, defineMode, refuse } from "../mode.ts";
import { MAIN, RELEASE_BOT, RELEASE_RULES, isReleaseTag } from "./accounts.ts";

export const mode = defineMode({
  ...RELEASE_RULES,
  mayPush: (actor, update) => {
    if (actor.name === RELEASE_BOT) return ALLOW;
    if (update.ref === MAIN) return refuse("main requires an approved pull request");
    if (isReleaseTag(update.ref)) return refuse("only the release bot may create release-* tags");
    return ALLOW;
  },
  deploysOn: async (event, ctx) => {
    if (event.ref !== MAIN && !isReleaseTag(event.ref)) return false;
    const main = (await ctx.repo.refs())[MAIN];
    return main !== undefined && (await ctx.repo.isAncestor(event.sha, main));
  },
});
