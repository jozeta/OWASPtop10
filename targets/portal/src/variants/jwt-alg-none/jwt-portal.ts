// The portal of the jwt-alg-none lesson: an ordinary portal (createPortal) with the A02 token API and its
// Try it console (a02/token-api.ts) mounted under the mode. What each mode decides is the TokenScheme its
// mode file passes in, above all how `verify` treats the token's own header. Ordinary, safe code.
import { SignJWT } from "jose";
import type { Router } from "express";
import { createPortal } from "../../account.ts";
import { tokenApi } from "../../a02/token-api.ts";
import type { Claims, TokenScheme } from "../../a02/token-api.ts";
import type { PortalDeps } from "../index.ts";

/** Every mode signs the tokens it hands out the same way: HS256 under the mode's own random key. */
export function issueHs256(key: Uint8Array, claims: Claims): Promise<string> {
  return new SignJWT({ ...claims }).setProtectedHeader({ alg: "HS256", typ: "JWT" }).sign(key);
}

/** A mode's portal; `scheme` is the mode's, from its mode file. */
export function jwtPortal(deps: PortalDeps, scheme: TokenScheme): Router {
  const p = createPortal(deps);
  p.router.use(tokenApi(deps, scheme));
  return p.router;
}
