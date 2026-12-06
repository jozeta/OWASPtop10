// The reset-host-poisoning lesson's tokens, the same in every mode (outside the lesson's diff): 32 random bytes from the
// operating system's secure generator, and only their SHA-256 in the database, as A07's Fixed. The token is not the
// flaw here; where the mailed link points is.
import { createHash, randomBytes } from "node:crypto";
import type { ResetTokens } from "../predictable-reset-token/reset-link.ts";

const sha256 = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

export const strongTokens: ResetTokens = {
  issue: () => randomBytes(32).toString("hex"),
  store: sha256,
  find: sha256,
};
