// Fixed: there is no key on any client. The points route is for Nordvik staff: the shop session's role
// decides, and a member's points change only through orders. The session is a cookie, and every
// 127.0.0.1 port is the same site, so the request must also be JSON (a cross-site form cannot send that
// without a preflight) from this shop's exact Origin.
import type { ModeFactory } from "../index.ts";
import { keyClub } from "./club.ts";
import type { ClubMode } from "./club.ts";

export const CLUB_CONFIG = {};

export const mode: ClubMode = {
  config: CLUB_CONFIG,
  authorize: ({ user, contentType, origin, host }) =>
    user.role === "admin" && /^application\/json\s*(;|$)/i.test(contentType ?? "") && origin !== undefined && host !== undefined && origin === `http://${host}`,
  refusal: "Only Nordvik staff can change points.",
};

export const fixed: ModeFactory = (deps) => keyClub(deps, mode);
