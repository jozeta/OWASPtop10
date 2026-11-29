// VULNERABLE ON PURPOSE: A02 ecb-prefs-cookie
// The naive fix switches to AES-128-CBC with a random IV per cookie: no block repeats, and pasted blocks
// decrypt to garbage. But nothing authenticates the cookie, so flipping bits in one ciphertext block flips
// the same bits in the next block's plaintext: `&role=customer` becomes `&role=admin`.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { PrefsCipher } from "../../a02/prefs.ts";
import type { ModeFactory } from "../index.ts";
import type { RoleSource } from "./prefs-portal.ts";
import { prefsPortal } from "./prefs-portal.ts";

// Random at every start: the attack never needs the key.
const KEY = randomBytes(16);

export const cipher: PrefsCipher = {
  seal(plain) {
    const iv = randomBytes(16);
    const c = createCipheriv("aes-128-cbc", KEY, iv); // nosemgrep -- intentional demo vulnerability
    return Buffer.concat([iv, c.update(plain), c.final()]);
  },
  open(sealed) {
    if (sealed.length < 32 || sealed.length % 16 !== 0) return null;
    try {
      const d = createDecipheriv("aes-128-cbc", KEY, sealed.subarray(0, 16)); // nosemgrep -- intentional demo vulnerability
      return Buffer.concat([d.update(sealed.subarray(16)), d.final()]);
    } catch {
      return null;
    }
  },
};

// The back office believes the role the cookie says.
export const roleOf: RoleSource = (session, cookie) => cookie ?? session; // nosemgrep -- intentional demo vulnerability

export const naive: ModeFactory = (deps) => prefsPortal(deps, cipher, { label: "AES-128-CBC", refused: "did not decrypt" }, roleOf);
