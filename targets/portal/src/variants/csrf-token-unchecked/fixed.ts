// Fixed: the request must come from the portal's exact Origin and carry this session's own token,
// compared in constant time (`sameToken`). A missing or empty token is refused, and so is a real token
// of another session, such as the one the attacker copied from her own form. Neither check depends on
// SameSite, which can't tell two ports of one host apart.
import type { ModeFactory } from "../index.ts";
import { checkOrigin, sameToken } from "../../settings.ts";
import { FIELD_CSRF, SHARING_MESSAGES, field, sharingRouter } from "./sharing.ts";

export const fixed: ModeFactory = (deps) =>
  sharingRouter(deps, (req, d, u) => {
    if (!checkOrigin(req, d)) return SHARING_MESSAGES.foreign;
    if (!sameToken(field(req, FIELD_CSRF), u.csrf)) return SHARING_MESSAGES.expired;
    return undefined;
  });
