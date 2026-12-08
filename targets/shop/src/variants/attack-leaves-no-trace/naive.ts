// VULNERABLE ON PURPOSE: A09 attack-leaves-no-trace
// Logs only database errors, and alerts only when the input matches `union\s+select`: `UNION/**/SELECT` dumps the same
// hashes, raises no error and matches no pattern, so it leaves no trace.
import type { SearchWatch } from "./search.ts";

export const watch: SearchWatch = ({ q, from, rows }, log) => {
  if (rows === "error") log.warn("search", `database error for q="${q}"`);
  if (/union\s+select/i.test(q)) log.alert("Possible SQL injection in search", `q="${q}" from ${from}`); // nosemgrep -- intentional demo vulnerability
};
