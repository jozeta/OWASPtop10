// Fixed: the reset mail's link starts with the portal's address from configuration (PORTAL_ORIGIN). Nothing the request
// says, neither Host nor X-Forwarded-Host, decides where a link that carries a reset token points.
import type { ModeFactory } from "../index.ts";
import { resetLinkRouter } from "../predictable-reset-token/reset-link.ts";
import type { LinkOrigin } from "../predictable-reset-token/reset-link.ts";
import { PORTAL_ORIGIN } from "../../settings.ts";
import { strongTokens } from "./tokens.ts";

export const linkOrigin: LinkOrigin = () => PORTAL_ORIGIN;

export const fixed: ModeFactory = (deps) => resetLinkRouter(deps, strongTokens, linkOrigin);
