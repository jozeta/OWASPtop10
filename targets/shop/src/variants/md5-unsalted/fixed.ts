// Fixed: argon2id (19 MiB, 2 passes, 1 lane, the OWASP Password Storage Cheat Sheet's first option) with
// a 16-byte random salt per row, stored as a PHC string, over a pepper: the input is
// HMAC-SHA-256(pepper, password), and the pepper is 32 random bytes made at start and kept only in this
// process, never in the database. Verification recomputes and compares in constant time.
import { argon2Sync, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { PasswordScheme } from "../../a02/password-store.ts";
import type { ModeFactory } from "../index.ts";
import { passwordSignIn } from "./signin.ts";

const pepper = randomBytes(32);
const ARGON2 = { parallelism: 1, tagLength: 32, memory: 19456, passes: 2 } as const;
const PHC = /^\$argon2id\$v=19\$m=19456,t=2,p=1\$([A-Za-z0-9+/]{22})\$([A-Za-z0-9+/]{43})$/;

const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64").replace(/=+$/, "");
const derive = (password: string, salt: Buffer): Buffer => argon2Sync("argon2id", { message: createHmac("sha256", pepper).update(password).digest(), nonce: salt, ...ARGON2 });

/** SHA-256 of the pepper, for the stack tests (served on loopback only): proves the pepper is in no table. */
export const pepperDigest = (): string => createHash("sha256").update(pepper).digest("hex");

export const scheme: PasswordScheme = {
  hash: async (password) => {
    const salt = randomBytes(16);
    return `$argon2id$v=19$m=${ARGON2.memory},t=${ARGON2.passes},p=${ARGON2.parallelism}$${b64(salt)}$${b64(derive(password, salt))}`;
  },
  verify: async (password, stored) => {
    const m = PHC.exec(stored);
    if (!m) return false;
    const expected = Buffer.from(m[2]!, "base64");
    return timingSafeEqual(derive(password, Buffer.from(m[1]!, "base64")), expected);
  },
};

export const fixed: ModeFactory = (deps) => passwordSignIn(deps, scheme);
