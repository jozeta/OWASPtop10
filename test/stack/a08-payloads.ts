// The A08 lessons' payloads and what each mode does with them: each lesson's stack test plays its own rows, and the
// Fixed matrix (a08-fixed-matrix.test.ts, Task 10) imports the table instead of repeating it.
import type { Mode } from "../../packages/trace/src/types.ts";

/**
 * unsigned-cookie: the shop's `nordvik_profile` values the lesson prints and forges. Base64 of the JSON as the shop
 * writes it (`JSON.stringify`, so `cookie-json.py encode` makes the same bytes); none of them needs padding.
 */
export const UNSIGNED_COOKIE = {
  /** Anna's own profile, `{"customer":"anna.berg","role":"customer"}`: Vulnerable's whole cookie, Naive's first part. */
  anna: "eyJjdXN0b21lciI6ImFubmEuYmVyZyIsInJvbGUiOiJjdXN0b21lciJ9",
  /** The forged `{"customer":"anna.berg","role":"admin"}`. */
  forged: "eyJjdXN0b21lciI6ImFubmEuYmVyZyIsInJvbGUiOiJhZG1pbiJ9",
  /** The forged profile with its unkeyed SHA-256 recomputed (`encode … --sha256`): Naive's bypass. */
  forgedHashed: "eyJjdXN0b21lciI6ImFubmEuYmVyZyIsInJvbGUiOiJhZG1pbiJ9.91246f4b580e8f3bc4d1467958de5ad073402935015b7b56152821bf1bf88608",
} as const;

/** Whether each forged cookie opens the back office, by mode (else the sign-in page says "Please sign in again."). */
export const UNSIGNED_COOKIE_OPENS: Readonly<Record<Mode, { forged: boolean; forgedHashed: boolean }>> = {
  vulnerable: { forged: true, forgedHashed: false },
  naive: { forged: false, forgedHashed: true },
  fixed: { forged: false, forgedHashed: false },
};

/** The back office's heading, the refusal on the sign-in page, and the trace note a refused cookie posts. */
export const UNSIGNED_COOKIE_OFFICE = "Back office · Orders";
export const UNSIGNED_COOKIE_AGAIN = "Please sign in again.";
export const UNSIGNED_COOKIE_NOTE = "profile: refused a cookie";
