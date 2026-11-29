// VULNERABLE ON PURPOSE: A02 jwt-alg-none
// The token's own header says how it is signed, and the verifier believes it: the header's `alg` picks the
// check from a table, and the table has an entry for "none", the check that accepts anything. A token with
// `{"alg":"none"}` and no signature at all is a valid token for whoever wrote it, claims included.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Claims, TokenScheme } from "../../a02/token-api.ts";
import type { ModeFactory } from "../index.ts";
import { issueHs256, jwtPortal } from "../../a02/jwt-portal.ts";

// Random at every start: the attack never needs the key.
const KEY = randomBytes(32);

type Check = (signingInput: string, signature: string) => boolean;
// No prototype: a header naming "constructor" must not find an inherited function.
const VERIFIERS: Record<string, Check> = Object.assign(Object.create(null) as Record<string, Check>, {
  HS256: (signingInput: string, signature: string) => {
    const expected = createHmac("sha256", KEY).update(signingInput).digest();
    const given = Buffer.from(signature, "base64url");
    return given.length === expected.length && timingSafeEqual(given, expected);
  },
});
VERIFIERS.none = () => true; // nosemgrep -- intentional demo vulnerability

export const scheme: TokenScheme = {
  issue: (claims) => issueHs256(KEY, claims),
  async verify(token) {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [head, body, signature] = parts as [string, string, string];
    const header = JSON.parse(Buffer.from(head, "base64url").toString()) as { alg?: unknown };
    if (typeof header?.alg !== "string") return null;
    const check = VERIFIERS[header.alg]; // nosemgrep -- intentional demo vulnerability
    if (!check || !check(`${head}.${body}`, signature)) return null;
    const claims = JSON.parse(Buffer.from(body, "base64url").toString()) as unknown;
    return typeof claims === "object" && claims !== null && !Array.isArray(claims) ? (claims as Claims) : null;
  },
};

export const vulnerable: ModeFactory = (deps) => jwtPortal(deps, scheme);
