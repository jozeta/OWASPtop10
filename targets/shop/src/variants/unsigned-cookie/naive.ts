// VULNERABLE ON PURPOSE: A08 unsigned-cookie
// Naive: the team added an integrity check, a SHA-256 of the base64 after a dot. There is no key in it, so anyone who
// edits the JSON recomputes the hash too (cookie-json.py encode --sha256), and the shop accepts the cookie.
import { createHash } from "node:crypto";
import type { ProfileCookie } from "./pages.ts";
import { asProfile, fromBase64, shopWith, toBase64 } from "./pages.ts";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export const cookie: ProfileCookie = {
  encode: (profile) => {
    const body = toBase64(profile);
    return `${body}.${sha256(body)}`;
  },
  decode: (value) => {
    const [body = "", hash, ...rest] = value.split(".");
    if (rest.length > 0 || hash !== sha256(body)) return null; // nosemgrep -- intentional demo vulnerability
    return asProfile(fromBase64(body));
  },
};

export const naive = shopWith(cookie);
