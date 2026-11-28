// VULNERABLE ON PURPOSE: A07 predictable-reset-token
// The reset token is the MD5 of the username and the time in seconds. Both are known to the attacker
// (the name is public, the second is in the server's Date header), so the five seconds around the
// answer give five candidates, and one of them opens the victim's link. It is stored as it is, too.
import { createHash } from "node:crypto";
import type { ModeFactory } from "../index.ts";
import { resetLinkRouter } from "./reset-link.ts";

export const vulnerable: ModeFactory = (deps) =>
  resetLinkRouter(deps, {
    issue: (u) => createHash("md5").update(`${u}:${Math.floor(Date.now() / 1000)}`).digest("hex"), // nosemgrep -- intentional demo vulnerability
    store: (token) => token,
    find: (token) => token,
  });
