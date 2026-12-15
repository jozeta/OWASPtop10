// VULNERABLE ON PURPOSE: CICD-SEC-10 history-rewrite-unlogged
// The forge alerts on a force push: an update whose old value is not an ancestor of its new one. It records nothing
// else, so the same rewrite done as two ordinary updates (delete main, then push a new main) raises nothing: a delete
// and a create are never "not a fast-forward".
import { defineMode } from "../mode.ts";
import { HISTORY_RULES, short } from "./accounts.ts";

export const mode = defineMode({
  ...HISTORY_RULES,
  audit: (update, log, ctx) => {
    const who = ctx.actor?.name ?? "-";
    if (update.kind === "update" && !update.fastForward) { // nosemgrep -- intentional demo vulnerability
      log.warn("push", `force push to ${update.ref} ${short(update.old)} → ${short(update.new)} by ${who}`);
      log.alert("Force push", `${who} force-pushed ${update.ref} (${short(update.old)} → ${short(update.new)})`);
    }
  },
});
