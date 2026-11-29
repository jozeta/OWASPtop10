// VULNERABLE ON PURPOSE: A02 jwt-alg-none
// The naive fix refuses the word "none", but the header still picks the verifier: the check compares the
// exact string, and the lookup lower-cases it. "None" and "NONE" are not "none" to the first and are to the
// second, so a token with `{"alg":"None"}` and no signature still passes.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Claims, TokenScheme } from "../../a02/token-api.ts";
import type { ModeFactory } from "../index.ts";
import { issueHs256, jwtPortal } from "../../a02/jwt-portal.ts";

// Random at every start: the attack never needs the key.
const KEY = randomBytes(32);

type Check = (signingInput: string, signature: string) => boolean;
// No prototype: a header naming "constructor" must not find an inherited function.
const VERIFIERS: Record<string, Check> = Object.assign(Object.create(null) as Record<string, Check>, {
  hs256: (signingInput: string, signature: string) => {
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
    if (header.alg === "none") return null;
    const check = VERIFIERS[header.alg.toLowerCase()]; // nosemgrep -- intentional demo vulnerability
    if (!check || !check(`${head}.${body}`, signature)) return null;
    const claims = JSON.parse(Buffer.from(body, "base64url").toString()) as unknown;
    return typeof claims === "object" && claims !== null && !Array.isArray(claims) ? (claims as Claims) : null;
  },
};

export const naive: ModeFactory = (deps) => jwtPortal(deps, scheme);
