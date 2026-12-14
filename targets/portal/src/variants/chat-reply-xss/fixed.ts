// Fixed: the reply is untrusted input, like anything a customer types, so Chat review shows it as text. The page's
// template escapes it, and whatever markup the model wrote is printed, never run.
import { FJORD_SYSTEM, textReply } from "../../ai/fjord.ts";
import type { FjordMode } from "../../ai/fjord.ts";

export const fjord: FjordMode = {
  system: FJORD_SYSTEM,
  render: textReply,
};
