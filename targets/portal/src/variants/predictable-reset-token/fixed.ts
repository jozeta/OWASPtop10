// Fixed: the token is 32 random bytes from the operating system's secure generator, nothing derived
// from the name or the clock. The database keeps only its SHA-256, so a leaked table holds no usable
// link; the plumbing uses a link once, for 15 minutes, and compares the stored hash in constant time.
import { createHash, randomBytes } from "node:crypto";
import type { ModeFactory } from "../index.ts";
import { resetLinkRouter } from "./reset-link.ts";

const sha256 = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

export const fixed: ModeFactory = (deps) =>
  resetLinkRouter(deps, {
    issue: () => randomBytes(32).toString("hex"),
    store: sha256,
    find: sha256,
  });
