// VULNERABLE ON PURPOSE: A02 key-in-bundle
// The Club app's signing key ships to every browser: it is part of the script's configuration, in plain
// sight in the file. Anyone who opens the script can sign a points request, and the server grants what
// a valid signature asks for.
import type { ModeFactory } from "../index.ts";
import { keyClub, validSignature } from "./club.ts";
import type { ClubMode } from "./club.ts";

export const CLUB_CONFIG = { signingKey: "DEMO-CLUB-SIGNING-KEY-NOT-REAL" }; // secret-scan:allow // nosemgrep -- intentional demo vulnerability

export const mode: ClubMode = {
  config: CLUB_CONFIG,
  authorize: ({ raw, signature }) => validSignature(CLUB_CONFIG.signingKey, raw, signature), // nosemgrep -- intentional demo vulnerability
  refusal: "Invalid signature.",
};

export const vulnerable: ModeFactory = (deps) => keyClub(deps, mode);
