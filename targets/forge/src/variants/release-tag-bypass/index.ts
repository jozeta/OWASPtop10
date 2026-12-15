// CICD-SEC-1 release-tag-bypass: its three modes, for the forge's registry (variants/index.ts).
import type { ForgeMode, Mode } from "../mode.ts";
import { mode as vulnerable } from "./vulnerable.ts";
import { mode as naive } from "./naive.ts";
import { mode as fixed } from "./fixed.ts";

export const RELEASE_TAG_BYPASS: Readonly<Record<Mode, ForgeMode>> = { vulnerable, naive, fixed };
