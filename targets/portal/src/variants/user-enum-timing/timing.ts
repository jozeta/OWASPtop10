// The pages of the timing lesson: the portal's own sign-in, with what a mode passes in, and the
// failure delay every mode uses. Ordinary, safe plumbing; which failures wait, and for how long, is
// decided by the mode files, so the diff shows it.
import { setTimeout as sleep } from "node:timers/promises";
import { createPortal } from "../../account.ts";
import type { Portal, SignIn, SignInKit } from "../../account.ts";
import type { PortalDeps } from "../index.ts";

export { sleep };

/** How long a failed sign-in waits before it answers: it slows down password guessing. */
export const FAIL_DELAY_MS = 200;

/** One mode's portal with the mode's sign-in. Every refusal is MESSAGES.invalid. */
export function timingRouter(deps: PortalDeps, signIn: SignIn): Portal {
  return createPortal(deps, { signIn });
}

/** Tells the trace how long this failure waits, and whether the name is a customer's. */
export function delayNote(kit: SignInKit, ms: number, known: boolean): void {
  kit.deps.trace({ variant: kit.deps.variant, mode: kit.deps.mode, kind: "note", detail: `failure delay: ${ms} ms (${known ? "known customer" : "unknown name"})` });
}
