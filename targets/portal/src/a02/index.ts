// The A02 (Cryptographic Failures) lessons on the portal: the cleartext sign-in, the preferences cookie,
// the two JWT lessons, the share links and the token in the browser. Each variant builds its modes from
// this folder's plumbing (token-api, prefs, share, app-page, help) and its own mode files; they are
// added here as their lessons land (Tasks 6 and 9 to 14).
import type { Mode } from "../../../../packages/trace/src/types.ts";
import type { ModeFactory } from "../variants/index.ts";

export const A02_VARIANTS: Record<string, Partial<Record<Mode, ModeFactory>>> = {};
