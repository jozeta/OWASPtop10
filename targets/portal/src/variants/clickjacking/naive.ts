// VULNERABLE ON PURPOSE: A05 clickjacking
// The naive fix sends frame-ancestors on the Account pages only, where the Sharing requests page is. The same request
// has an Accept button on the Overview too, and the Overview can still be framed.
import type { ModeFactory } from "../index.ts";
import { clickjackingRouter } from "./requests.ts";
import type { FrameAncestors } from "./requests.ts";

const frameAncestors: FrameAncestors = (path, own) => (path.startsWith("/account/") ? own : undefined); // nosemgrep -- intentional demo vulnerability

export const naive: ModeFactory = (deps) => clickjackingRouter(deps, frameAncestors);
