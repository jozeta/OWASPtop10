// CICD-SEC-10 history-rewrite-unlogged, fixed: every ref update is a line in the Audit log with its old and new value
// and who made it, and any new value of main that main's last value is not an ancestor of raises "History of main was
// rewritten". The last value outlives a delete (ctx.lastMain), so deleting main and pushing an older commit is caught
// like a force push. It detects, it doesn't block: protecting main is the second layer (the lesson's Fix).
import { ZERO_SHA, defineMode } from "../mode.ts";
import { HISTORY_RULES, MAIN, REWRITTEN, short } from "./accounts.ts";

export const mode = defineMode({
  ...HISTORY_RULES,
  audit: async (update, log, ctx) => {
    const who = ctx.actor?.name ?? "-";
    const line = `${update.kind} ${update.ref} ${short(update.old)} → ${short(update.new)} by ${who}`;
    if (update.ref !== MAIN) return log.info("push", line);
    if (update.new === ZERO_SHA) return log.warn("push", line);
    const last = ctx.lastMain;
    if (last !== null && !(await ctx.repo.isAncestor(last, update.new))) {
      log.warn("push", `${line}, not a fast-forward of ${short(last)}`);
      log.alert(REWRITTEN, `${who} set main to ${short(update.new)}; ${short(last)} is no longer in its history`);
      return;
    }
    log.info("push", line);
  },
});
