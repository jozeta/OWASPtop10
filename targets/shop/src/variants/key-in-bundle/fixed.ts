// Fixed: there is no key on any client. The points route is for Nordvik staff: the shop session's role
// decides, and a member's points change only through orders.
import type { ModeFactory } from "../index.ts";
import { keyClub } from "./club.ts";
import type { ClubMode } from "./club.ts";

export const CLUB_CONFIG = {};

export const mode: ClubMode = {
  config: CLUB_CONFIG,
  authorize: ({ user }) => user.role === "admin",
  refusal: "Only Nordvik staff can change points.",
};

export const fixed: ModeFactory = (deps) => keyClub(deps, mode);
