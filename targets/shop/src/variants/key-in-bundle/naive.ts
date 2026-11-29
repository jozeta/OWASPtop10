// VULNERABLE ON PURPOSE: A02 key-in-bundle
// The naive fix takes the key out of the script and has the app fetch it from api/club/config after
// sign-in. The key is still on the client: any signed-in member can read it from that API, as the app
// does, and sign any request. The guard is unchanged.
import type { ModeFactory } from "../index.ts";
import { keyClub, validSignature } from "./club.ts";
import type { ClubMode } from "./club.ts";

const SIGNING_KEY = "DEMO-CLUB-SIGNING-KEY-NOT-REAL"; // secret-scan:allow // nosemgrep -- intentional demo vulnerability

export const CLUB_CONFIG = {};

export const mode: ClubMode = {
  config: CLUB_CONFIG,
  configApi: () => ({ signingKey: SIGNING_KEY }), // nosemgrep -- intentional demo vulnerability
  authorize: ({ raw, signature }) => validSignature(SIGNING_KEY, raw, signature), // nosemgrep -- intentional demo vulnerability
  refusal: "Invalid signature.",
};

export const naive: ModeFactory = (deps) => keyClub(deps, mode);
