// Fixed: argon2id (19 MiB, 2 passes, 1 lane, the OWASP Password Storage Cheat Sheet's first option) with
// a 16-byte random salt per row, stored as a PHC string, over a pepper: the input is
// HMAC-SHA-256(pepper, password), and the pepper is 32 random bytes made at start and kept only in this
// process, never in the database. Verification recomputes and compares in constant time.
import { argon2, createHmac, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { PEPPER, encodePhc, newSalt, parsePhc } from "../../a02/argon2-store.ts";
import type { PasswordScheme } from "../../a02/password-store.ts";
import type { ModeFactory } from "../index.ts";
import { passwordSignIn } from "./signin.ts";

export { pepperDigest } from "../../a02/argon2-store.ts";

const ARGON2 = { parallelism: 1, tagLength: 32, memory: 19456, passes: 2 } as const;

// The async argon2 runs on the thread pool: a sign-in does not stop the event loop for its 19 MiB.
const argon2id = promisify(argon2);
const derive = (password: string, salt: Buffer): Promise<Buffer> => argon2id("argon2id", { message: createHmac("sha256", PEPPER).update(password).digest(), nonce: salt, ...ARGON2 });

export const scheme: PasswordScheme = {
  hash: async (password) => {
    const salt = newSalt();
    return encodePhc(ARGON2, salt, await derive(password, salt));
  },
  verify: async (password, stored) => {
    const row = parsePhc(stored, ARGON2);
    return row !== undefined && timingSafeEqual(await derive(password, row.salt), row.tag);
  },
};

export const fixed: ModeFactory = (deps) => passwordSignIn(deps, scheme);
