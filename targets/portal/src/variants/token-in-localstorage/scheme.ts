// The token of the token-in-localstorage lesson (A02), the same in every mode: an HS256 JWT under a key made at
// start (32 random bytes, one per mode, never written anywhere), checked with jose and an explicit algorithms
// list, issuer, audience and the clock. The token is sound; what the modes decide is where the app keeps it.
// Ordinary, safe code.
import { randomBytes } from "node:crypto";
import { jwtVerify } from "jose";
import { issueHs256 } from "../../a02/jwt-portal.ts";
import { TOKEN_AUDIENCE, TOKEN_ISSUER } from "../../a02/token-api.ts";
import type { Claims, TokenScheme } from "../../a02/token-api.ts";

export function appScheme(): TokenScheme {
  const key = randomBytes(32);
  return {
    issue: (claims) => issueHs256(key, claims),
    async verify(token) {
      const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"], issuer: TOKEN_ISSUER, audience: TOKEN_AUDIENCE, currentDate: new Date(), requiredClaims: ["sub", "exp"] });
      return payload.role === "customer" || payload.role === "admin" ? (payload as unknown as Claims) : null;
    },
  };
}
