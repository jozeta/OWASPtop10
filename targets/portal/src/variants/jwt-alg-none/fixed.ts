// Fixed: the verifier decides the algorithm, not the token. jose's jwtVerify gets an explicit list with
// HS256 alone, so a header naming none, None, NONE or anything else is refused before any signature is
// looked at; the issuer, the audience and the clock are checked as well, and the claims the portal relies
// on (sub, exp, a known role) must be there.
import { randomBytes } from "node:crypto";
import { jwtVerify } from "jose";
import type { Claims, TokenScheme } from "../../a02/token-api.ts";
import type { ModeFactory } from "../index.ts";
import { issueHs256, jwtPortal } from "../../a02/jwt-portal.ts";

// Random at every start, and it never leaves the process.
const KEY = randomBytes(32);

export const scheme: TokenScheme = {
  issue: (claims) => issueHs256(KEY, claims),
  async verify(token) {
    const { payload } = await jwtVerify(token, KEY, { algorithms: ["HS256"], issuer: "nordvik-portal", audience: "nordvik-app", currentDate: new Date(), requiredClaims: ["sub", "exp"] });
    return payload.role === "customer" || payload.role === "admin" ? (payload as unknown as Claims) : null;
  },
};

export const fixed: ModeFactory = (deps) => jwtPortal(deps, scheme);
