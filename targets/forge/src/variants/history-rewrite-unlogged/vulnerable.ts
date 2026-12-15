// VULNERABLE ON PURPOSE: CICD-SEC-10 history-rewrite-unlogged
// The forge records nothing about ref updates: a push that rewrites main, a delete of main, a new main, all leave the
// Audit log as it was. Nobody can tell that a reviewed commit left main's history, or who took it out.
import { defineMode } from "../mode.ts";
import { HISTORY_RULES } from "./accounts.ts";

export const mode = defineMode({
  ...HISTORY_RULES,
  audit: () => undefined, // nosemgrep -- intentional demo vulnerability
});
