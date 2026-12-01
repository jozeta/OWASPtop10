// Fixed: every answer of the portal, pages, redirects, 404s and errors, says who may frame it: only the site itself
// (here the presenter's origin, which stands in for it; a production site sends 'self' or 'none'). A frame on any other
// site is refused by the browser before the page shows, so there is nothing to click.
import type { ModeFactory } from "../index.ts";
import { clickjackingRouter } from "./requests.ts";
import type { FrameAncestors } from "./requests.ts";

const frameAncestors: FrameAncestors = (_path, own) => own;

export const fixed: ModeFactory = (deps) => clickjackingRouter(deps, frameAncestors);
