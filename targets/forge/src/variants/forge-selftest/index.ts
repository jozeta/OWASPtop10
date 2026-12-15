// The stack tests' own forge policy (P-F15): not a lesson, in no catalog, the same in all three modes. It exercises
// every path of the plumbing with a plain rule each: one account (a password and a token), one protected branch,
// main's pipeline file, one secret name, a deploy from main, the mode's own deploy token, and an audit line per update.
import { ALLOW, defineMode, refuse, sameSecret } from "../mode.ts";
import { deployToken } from "../../secrets.ts";

export const SELFTEST_USER = "selftest";
export const SELFTEST_PASSWORD = "fjord-selftest-31"; // secret-scan:allow -- the test account's demo password
export const SELFTEST_TOKEN = "DEMO-SELFTEST-TOKEN-NOT-REAL"; // secret-scan:allow
export const SELFTEST_LOCKED = "refs/heads/locked";

export const SELFTEST = defineMode({
  authenticate(user, secret) {
    if (user !== SELFTEST_USER) return null;
    if (sameSecret(secret, SELFTEST_PASSWORD)) return { name: user, via: "password" };
    if (sameSecret(secret, SELFTEST_TOKEN)) return { name: user, via: "token" };
    return null;
  },
  mayPush(_actor, update) {
    return update.ref === SELFTEST_LOCKED ? refuse("locked is a protected branch") : ALLOW;
  },
  secretsFor: (event) => (event.isPull ? [] : ["DEPLOY_TOKEN"]),
  deploysOn: (event) => event.ref === "refs/heads/main",
  mayDeploy: (token, _ref, ctx) => (sameSecret(token, deployToken(ctx.lesson, ctx.mode)) ? ALLOW : refuse("This token can't deploy.")),
  audit(update, log, ctx) {
    log.info("push", `${update.kind} ${update.ref} ${update.old.slice(0, 7)}..${update.new.slice(0, 7)} by ${ctx.actor?.name ?? "-"}${update.fastForward ? "" : " (not a fast-forward)"}`);
  },
});
