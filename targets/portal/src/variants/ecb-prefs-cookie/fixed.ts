// Fixed: the preferences cookie is sealed with AES-256-GCM, authenticated encryption. A random 96-bit nonce
// per cookie, the mode as additional data and a 16-byte tag: a cookie with any byte changed, cut, pasted or
// taken from another mode fails authentication, and the portal falls back to the default preferences.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { PrefsCipher } from "../../a02/prefs.ts";
import type { ModeFactory } from "../index.ts";
import type { RoleSource } from "./prefs-portal.ts";
import { prefsPortal } from "./prefs-portal.ts";

// Random at every start, and it never leaves the process.
const KEY = randomBytes(32);
const AAD = Buffer.from("ecb-prefs-cookie/fixed");
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

export const cipher: PrefsCipher = {
  seal(plain) {
    const iv = randomBytes(NONCE_BYTES);
    const c = createCipheriv("aes-256-gcm", KEY, iv, { authTagLength: TAG_BYTES });
    c.setAAD(AAD);
    const body = Buffer.concat([c.update(plain), c.final()]);
    return Buffer.concat([iv, body, c.getAuthTag()]);
  },
  open(sealed) {
    if (sealed.length < NONCE_BYTES + TAG_BYTES) return null;
    try {
      const d = createDecipheriv("aes-256-gcm", KEY, sealed.subarray(0, NONCE_BYTES), { authTagLength: TAG_BYTES });
      d.setAAD(AAD);
      d.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
      return Buffer.concat([d.update(sealed.subarray(NONCE_BYTES, sealed.length - TAG_BYTES)), d.final()]);
    } catch {
      return null;
    }
  },
};

// The back office decides on the session's role; a role in the cookie is ignored.
export const roleOf: RoleSource = (session) => session;

export const fixed: ModeFactory = (deps) => prefsPortal(deps, cipher, { label: "AES-256-GCM", refused: "failed authentication" }, roleOf);
