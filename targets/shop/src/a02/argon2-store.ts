// The plumbing A02's Fixed password modes share (ordinary, safe code): the pepper made at start, the PHC
// string format and the dummy hash an unknown user is verified against. What makes each lesson's fix, the
// `argon2Sync("argon2id", ...)` call with its parameters and the HMAC over the pepper, stays visible in
// that lesson's own fixed.ts, so its Fix diff shows the real change.
import { createHash, randomBytes } from "node:crypto";
import type { PasswordScheme } from "./password-store.ts";

/** argon2id's cost parameters, as a lesson's fixed.ts spells them (Node's `crypto.argon2Sync` names). */
export interface Argon2Params {
  parallelism: number;
  tagLength: number;
  memory: number;
  passes: number;
}

/** 32 random bytes made when the shop starts, held only in this process: never in a table, the repo or compose. */
export const PEPPER: Buffer = randomBytes(32);

/** SHA-256 of the pepper, for the stack tests (served on loopback only): proves the pepper is in no table. */
export const pepperDigest = (): string => createHash("sha256").update(PEPPER).digest("hex");

/** A fresh 16-byte salt for one row. */
export const newSalt = (): Buffer => randomBytes(16);

const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64").replace(/=+$/, "");
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `$argon2id$v=19$m=…,t=…,p=…$<salt>$<tag>` (the PHC string format, unpadded base64). */
export const encodePhc = (params: Argon2Params, salt: Uint8Array, tag: Uint8Array): string =>
  `$argon2id$v=19$m=${params.memory},t=${params.passes},p=${params.parallelism}$${b64(salt)}$${b64(tag)}`;

/** The salt and tag of a PHC string that carries exactly `params` and 16-byte salt, 32-byte tag; undefined for anything else. */
export function parsePhc(stored: string, params: Argon2Params): { salt: Buffer; tag: Buffer } | undefined {
  const m = new RegExp(`^\\$argon2id\\$v=19\\$${escaped(`m=${params.memory},t=${params.passes},p=${params.parallelism}`)}\\$([A-Za-z0-9+/]{22})\\$([A-Za-z0-9+/]{43})$`).exec(stored);
  return m ? { salt: Buffer.from(m[1]!, "base64"), tag: Buffer.from(m[2]!, "base64") } : undefined;
}

const dummies = new WeakMap<PasswordScheme, Promise<string>>();
/**
 * A stored value of the scheme's own kind, made once from a random password nobody knows. Sign-in verifies
 * an unknown user's password against it, so the time does not tell which users exist.
 */
export const dummyStored = (scheme: PasswordScheme): Promise<string> => {
  let made = dummies.get(scheme);
  if (!made) dummies.set(scheme, (made = scheme.hash(randomBytes(24).toString("hex"))));
  return made;
};
