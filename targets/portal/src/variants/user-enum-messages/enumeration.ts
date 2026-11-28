// The pages of the user-enumeration lesson: the portal's own sign-in and reset, with what a mode passes
// in. Ordinary, safe plumbing; what the sign-in and the reset answer is decided by the mode files, so
// the diff shows it.
import { createPortal } from "../../account.ts";
import type { Portal, PortalOptions, SignIn } from "../../account.ts";
import type { PortalDeps } from "../index.ts";

/** One mode's portal: the default sign-in and the neutral reset answer unless the mode passes its own. */
export function enumerationRouter(deps: PortalDeps, opts: { signIn?: SignIn; resetNotice?: PortalOptions["resetNotice"] }): Portal {
  return createPortal(deps, opts);
}
