// Fixed: the cookie carries a MAC only the server can make, HMAC-SHA-256 over the base64 with a secret key, and the
// key's id. The keys are random at every start and never leave the process. New cookies are signed with the first
// key; a cookie made with the previous one still verifies until it is retired (rotation).
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Profile, ProfileCookie } from "./pages.ts";
import { asProfile, fromBase64, shopWith, toBase64 } from "./pages.ts";

const KEYS = [{ kid: "k2", key: randomBytes(32) }, { kid: "k1", key: randomBytes(32) }];
const MAC = /^[0-9a-f]{64}$/;

const mac = (key: Buffer, body: string) => createHmac("sha256", key).update(body).digest();

/** The profile's cookie signed with the key `kid` (the shop signs with the first; a test signs with k1). */
export function signWith(kid: string, profile: Profile): string {
  const signing = KEYS.find((k) => k.kid === kid);
  if (!signing) throw new Error(`unknown key id ${kid}`);
  const body = toBase64(profile);
  return `${body}.${kid}.${mac(signing.key, body).toString("hex")}`;
}

export const cookie: ProfileCookie = {
  encode: (profile) => signWith(KEYS[0]!.kid, profile),
  decode: (value) => {
    const [body = "", kid, tag = "", ...rest] = value.split(".");
    const signing = KEYS.find((k) => k.kid === kid);
    if (!signing || rest.length > 0 || !MAC.test(tag)) return null;
    if (!timingSafeEqual(Buffer.from(tag, "hex"), mac(signing.key, body))) return null;
    return asProfile(fromBase64(body));
  },
};

export const fixed = shopWith(cookie);
