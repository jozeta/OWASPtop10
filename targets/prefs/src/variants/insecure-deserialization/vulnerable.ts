// VULNERABLE ON PURPOSE: A08 insecure-deserialization
// The cookie's text goes to node-serialize, which runs any value marked _$$ND_FUNC$$_ as code while it reads it.
import { unserialize } from "../../node-serialize.ts";
import { prefsOf } from "../../prefs.ts";
import type { Prefs } from "../../prefs.ts";

export function readPrefs(text: string): Prefs | null {
  const prefs = unserialize(text); // nosemgrep -- intentional demo vulnerability
  return prefsOf(prefs);
}
