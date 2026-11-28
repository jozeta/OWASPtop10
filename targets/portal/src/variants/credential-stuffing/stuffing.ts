// The pages of the credential-stuffing lesson: the portal's own sign-in, with what a mode passes in.
// Ordinary, safe plumbing every mode shares: the one-time form tokens Naive puts in its form, and the
// breach corpus Fixed screens passwords against. Whether a sign-in uses either is decided by the mode
// files, so the diff shows it.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Request } from "express";
import { createPortal } from "../../account.ts";
import type { Portal, SignIn, SignInKit } from "../../account.ts";
import type { Safe } from "../../views.ts";
import type { PortalDeps } from "../index.ts";

/** One mode's portal: the default sign-in unless the mode passes its own, and its extra form fields. */
export function stuffingRouter(deps: PortalDeps, opts: { signIn?: SignIn; loginFields?: (req: Request) => Safe }): Portal {
  return createPortal(deps, opts);
}

export interface FormTokens {
  /** A new single-use token (32 hex characters). */
  issue(): string;
  /** Whether `token` was issued, unused and not expired; it is used up either way. */
  take(token: string): boolean;
}

/**
 * Single-use form tokens in this process's memory. Bounded like the sessions: once `max` are open the
 * oldest goes, so a flood of form loads can only expire other open forms (a reload gets a new one),
 * never lock an account.
 */
export function createFormTokens(max = 1000, ttlMs = 600_000): FormTokens {
  const open = new Map<string, number>();
  return {
    issue() {
      const token = randomBytes(16).toString("hex");
      open.set(token, Date.now() + ttlMs);
      if (open.size > max) open.delete(open.keys().next().value!);
      return token;
    },
    take(token) {
      const expires = open.get(token);
      open.delete(token);
      return expires !== undefined && Date.now() < expires;
    },
  };
}

// SHA-1 of every password in the Fjallgear leak and of 20 common ones, one per line: a stand-in for a
// breach corpus such as Pwned Passwords (which a real portal asks by hash prefix, k-anonymity).
const CORPUS = new Set(readFileSync(new URL("breached-sha1.txt", import.meta.url), "utf8").split("\n").filter(Boolean));

/** Whether this exact password appears in a known breach. */
export function breached(secret: string): boolean {
  return CORPUS.has(createHash("sha1").update(secret, "utf8").digest("hex"));
}

/** A trace note for this mode's sign-in. */
export const note = (kit: SignInKit, detail: string): void => kit.deps.trace({ variant: kit.deps.variant, mode: kit.deps.mode, kind: "note", detail });
