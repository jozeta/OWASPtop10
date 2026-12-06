// The unsigned-update lesson's three update policies, by mode (R7). The agent runs one instance per mode, each with
// its mode's policy.
import type { UpdatePolicy } from "../../release.ts";
import { policy as fixed } from "./fixed.ts";
import { policy as naive } from "./naive.ts";
import { policy as vulnerable } from "./vulnerable.ts";

export const MODES = ["vulnerable", "naive", "fixed"] as const;
export type Mode = (typeof MODES)[number];

export const POLICIES: Readonly<Record<Mode, UpdatePolicy>> = { vulnerable, naive, fixed };
