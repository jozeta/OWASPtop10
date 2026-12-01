// VULNERABLE ON PURPOSE: A05 clickjacking
// The portal sends no frame-ancestors (and drops the site-wide one), so any site can show its pages in a frame. The
// attacker's prize game frames Erik's Sharing requests page, invisible, with its Accept button exactly under "Claim
// your prize": his own click on the real page accepts, session token and all.
import type { ModeFactory } from "../index.ts";
import { clickjackingRouter } from "./requests.ts";
import type { FrameAncestors } from "./requests.ts";

const frameAncestors: FrameAncestors = () => undefined; // nosemgrep -- intentional demo vulnerability

export const vulnerable: ModeFactory = (deps) => clickjackingRouter(deps, frameAncestors);
