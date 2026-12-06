// The insecure-deserialization lesson's three readers, by mode (R5): each turns the cookie's text into Prefs, or
// null to refuse it. read-child.ts runs the one its mode names, in a process of its own.
import type { Prefs } from "../../prefs.ts";
import { readPrefs as fixed } from "./fixed.ts";
import { readPrefs as naive } from "./naive.ts";
import { readPrefs as vulnerable } from "./vulnerable.ts";

export const MODES = ["vulnerable", "naive", "fixed"] as const;
export type Mode = (typeof MODES)[number];
export const isMode = (m: string): m is Mode => (MODES as readonly string[]).includes(m);

export const READERS: Readonly<Record<Mode, (text: string) => Prefs | null>> = { vulnerable, naive, fixed };
