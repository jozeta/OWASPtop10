// VULNERABLE ON PURPOSE: A07 predictable-reset-token
// The naive fix uses the time in milliseconds: a thousand candidates in every second. But the attacker
// chooses when to look: two requests of her own around the victim's, whose tokens give their own
// milliseconds away, pin the victim's to the few in between. Still stored as it is.
import { createHash } from "node:crypto";
import type { ModeFactory } from "../index.ts";
import { resetLinkRouter } from "./reset-link.ts";

export const naive: ModeFactory = (deps) =>
  resetLinkRouter(deps, {
    issue: (u) => createHash("md5").update(`${u}:${Date.now()}`).digest("hex"), // nosemgrep -- intentional demo vulnerability
    store: (token) => token,
    find: (token) => token,
  });
