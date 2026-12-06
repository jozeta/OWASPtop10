// VULNERABLE ON PURPOSE: A08 insecure-deserialization
// Naive: the raw text is searched for _$$ND_FUNC$$_ first, but unserialize() runs JSON.parse, which turns _$$ND_FUNC$$_ into the flag after the search.
import { unserialize } from "../../node-serialize.ts";
import { prefsOf } from "../../prefs.ts";
import type { Prefs } from "../../prefs.ts";

export function readPrefs(text: string): Prefs | null {
  if (text.includes("_$$ND_FUNC$$_")) return null;
  const prefs = unserialize(text); // nosemgrep -- intentional demo vulnerability
  return prefsOf(prefs);
}
