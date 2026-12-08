// VULNERABLE ON PURPOSE: A09 attack-leaves-no-trace
// The search logs nothing: not the input, not the database's error, not who asked. A UNION that dumps every password
// hash looks exactly like a customer looking for a blanket.
import type { SearchWatch } from "./search.ts";

export const watch: SearchWatch = () => {}; // nosemgrep -- intentional demo vulnerability
