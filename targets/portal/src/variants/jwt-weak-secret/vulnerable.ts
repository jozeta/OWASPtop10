// VULNERABLE ON PURPOSE: A02 jwt-weak-secret
// The HS256 secret is a word from a list: whoever holds one token can try every word of a wordlist against its
// signature offline, and a cracked secret signs any claims at all.
import { createHmac, timingSafeEqual } from "node:crypto";
import { SignJWT } from "jose";
import type { Claims, TokenScheme } from "../../a02/token-api.ts";
import type { ModeFactory } from "../index.ts";
import { jwtPortal } from "../jwt-alg-none/jwt-portal.ts";

const SECRET = "nordvik2021"; // secret-scan:allow // nosemgrep -- intentional demo vulnerability

export const scheme: TokenScheme = {
  issue: (claims) => new SignJWT({ ...claims }).setProtectedHeader({ alg: "HS256", typ: "JWT" }).sign(new TextEncoder().encode(SECRET)), // nosemgrep -- intentional demo vulnerability
  async verify(token) {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [head, body, signature] = parts as [string, string, string];
    const header = JSON.parse(Buffer.from(head, "base64url").toString()) as { alg?: unknown };
    if (header?.alg !== "HS256") return null;
    const expected = createHmac("sha256", SECRET).update(`${head}.${body}`).digest(); // nosemgrep -- intentional demo vulnerability
    const given = Buffer.from(signature, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const claims = JSON.parse(Buffer.from(body, "base64url").toString()) as unknown;
    return typeof claims === "object" && claims !== null && !Array.isArray(claims) ? (claims as Claims) : null;
  },
};

export const vulnerable: ModeFactory = (deps) => jwtPortal(deps, scheme);
