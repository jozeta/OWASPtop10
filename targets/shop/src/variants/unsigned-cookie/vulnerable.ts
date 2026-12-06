// VULNERABLE ON PURPOSE: A08 unsigned-cookie
// The profile cookie is base64 of the customer's JSON and nothing else: nobody signed it, so the shop takes whatever
// JSON the browser sends back. Anyone edits "role" to "admin", encodes it again, and the back office opens.
import type { ProfileCookie } from "./pages.ts";
import { asProfile, fromBase64, shopWith, toBase64 } from "./pages.ts";

export const cookie: ProfileCookie = {
  encode: (profile) => toBase64(profile),
  decode: (value) => asProfile(fromBase64(value)), // nosemgrep -- intentional demo vulnerability
};

export const vulnerable = shopWith(cookie);
