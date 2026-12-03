// The imagemagick-file-read lesson's modes by name. The mode files hold what differs: which magick, and the scrubber.
import type { ConvertMode } from "../../convert.ts";
import { fixed } from "./fixed.ts";
import { naive } from "./naive.ts";
import { vulnerable } from "./vulnerable.ts";

export const MODES: Readonly<Record<"vulnerable" | "naive" | "fixed", ConvertMode>> = { vulnerable, naive, fixed };
