// Fixed: there is no shared secret to guess. The portal signs ES256 with a key pair made at start; the private
// half never leaves the process and only the public half is published (api/v2/jwks.json). Anyone can check a
// token, nobody but the portal can make one, and a wordlist has nothing to try. jose's jwtVerify gets an
// explicit algorithms list with ES256 alone, so an HS256 token (signed with a guessed secret, or with the public
// key's own text) is refused before any signature is looked at; issuer, audience and the clock are checked too.
import { calculateJwkThumbprint, exportJWK, generateKeyPair, jwtVerify, SignJWT } from "jose";
import type { JWK } from "jose";
import { createPortal } from "../../account.ts";
import { tokenApi } from "../../a02/token-api.ts";
import type { Claims, TokenScheme } from "../../a02/token-api.ts";
import type { ModeFactory } from "../index.ts";

// Made at every start, never written anywhere.
const { publicKey, privateKey } = await generateKeyPair("ES256");
const publicJwk: JWK = await exportJWK(publicKey);
const kid = await calculateJwkThumbprint(publicJwk);

/** The public key as a JWKS: what the API publishes at api/v2/jwks.json. */
export const jwks = { keys: [{ ...publicJwk, kid, use: "sig", alg: "ES256" }] };

export const scheme: TokenScheme = {
  issue: (claims) => new SignJWT({ ...claims }).setProtectedHeader({ alg: "ES256", typ: "JWT", kid }).sign(privateKey),
  async verify(token) {
    const { payload } = await jwtVerify(token, publicKey, { algorithms: ["ES256"], issuer: "nordvik-portal", audience: "nordvik-app", currentDate: new Date(), requiredClaims: ["sub", "exp"] });
    return payload.role === "customer" || payload.role === "admin" ? (payload as unknown as Claims) : null;
  },
};

export const fixed: ModeFactory = (deps) => {
  const p = createPortal(deps);
  p.router.get("/api/v2/jwks.json", (_req, res) => {
    res.type("application/json").setHeader("cache-control", "no-store").send(JSON.stringify(jwks));
  });
  p.router.use(tokenApi(deps, scheme));
  return p.router;
};
