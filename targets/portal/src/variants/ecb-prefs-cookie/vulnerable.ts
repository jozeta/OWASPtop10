// VULNERABLE ON PURPOSE: A02 ecb-prefs-cookie
// The preferences cookie is encrypted with AES-128 in ECB mode: every 16-byte block is encrypted on its own,
// so equal blocks in give equal blocks out, and blocks cut from two cookies paste into a new one that still
// decrypts, `&role=admin` included. Nothing authenticates the cookie, and the back office trusts its role.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { PrefsCipher } from "../../a02/prefs.ts";
import type { ModeFactory } from "../index.ts";
import type { RoleSource } from "./prefs-portal.ts";
import { prefsPortal } from "./prefs-portal.ts";

// Random at every start: the attack never needs the key.
const KEY = randomBytes(16);

export const cipher: PrefsCipher = {
  seal(plain) {
    const c = createCipheriv("aes-128-ecb", KEY, null); // nosemgrep -- intentional demo vulnerability
    return Buffer.concat([c.update(plain), c.final()]);
  },
  open(sealed) {
    try {
      const d = createDecipheriv("aes-128-ecb", KEY, null); // nosemgrep -- intentional demo vulnerability
      return Buffer.concat([d.update(sealed), d.final()]);
    } catch {
      return null;
    }
  },
};

// The back office believes the role the cookie says.
export const roleOf: RoleSource = (session, cookie) => cookie ?? session; // nosemgrep -- intentional demo vulnerability

export const vulnerable: ModeFactory = (deps) => prefsPortal(deps, cipher, { label: "AES-128-ECB", refused: "did not decrypt" }, roleOf);
