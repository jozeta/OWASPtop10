// CICD-SEC-10 history-rewrite-unlogged: its three modes, for the forge's registry (variants/index.ts).
import type { ForgeMode, Mode } from "../mode.ts";
import { mode as vulnerable } from "./vulnerable.ts";
import { mode as naive } from "./naive.ts";
import { mode as fixed } from "./fixed.ts";

export const HISTORY_REWRITE_UNLOGGED: Readonly<Record<Mode, ForgeMode>> = { vulnerable, naive, fixed };
