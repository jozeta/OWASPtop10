// The pages of the credential-stuffing lesson: the portal's own sign-in, with what a mode passes in.
// Ordinary, safe plumbing every mode shares: the one-time form tokens Naive puts in its form, and the
// breach corpus Fixed screens passwords against, with its capped notice mail. Whether a sign-in uses either is decided by the mode
// files, so the diff shows it.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Request, Response } from "express";
import { afterResponse, createPortal } from "../../account.ts";
import type { Portal, PortalUser, SignIn, SignInKit } from "../../account.ts";
import { sendMail } from "../../mailer.ts";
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

export interface NoticeCap {
  /** Whether customer `id` may be sent a notice now (none in the window); a yes starts a new window. */
  first(id: number): boolean;
}

/**
 * At most one notice per customer per `windowMs` (15 minutes), so replaying a list cannot flood a
 * mailbox. Keyed by customer id, which only a right password reaches, so its entries are real
 * customers; bounded anyway (the oldest goes once `max` are kept). Synchronous: check and record are one step.
 */
export function createNoticeCap(max = 1000, windowMs = 900_000): NoticeCap {
  const sent = new Map<number, number>();
  return {
    first(id) {
      const now = Date.now();
      const last = sent.get(id);
      if (last !== undefined && now - last < windowMs) return false;
      sent.delete(id);
      sent.set(id, now);
      if (sent.size > max) sent.delete(sent.keys().next().value!);
      return true;
    },
  };
}

/**
 * Mails the breach notice to the customer's stored address once the answer has gone out (or the client
 * left before it finished), so a breached password takes no longer to answer than a wrong one.
 * sendMail never rejects.
 */
export function mailBreachNotice(deps: PortalDeps, res: Response, user: PortalUser): void {
  afterResponse(res, () => {
    void sendMail(deps, {
      to: user.email,
      subject: "Your Nordvik password was found in a data breach",
      text: "Someone signed in to your Nordvik account with your password, and that password appeared in a data breach on another site. We did not let them in, and the password no longer signs anyone in. Choose a new one with Forgot your password on the sign-in page.",
    });
  });
}

/** A trace note for this mode's sign-in. */
export const note = (kit: SignInKit, detail: string): void => kit.deps.trace({ variant: kit.deps.variant, mode: kit.deps.mode, kind: "note", detail });
