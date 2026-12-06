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

/**
 * unsigned-webhook: the payment event the lesson's `curl` posts (R3), and the address Naive's X-Forwarded-For claims
 * (Fjordpay's published sender). The body is sent byte for byte as written here.
 */
export const UNSIGNED_WEBHOOK = {
  body: '{"id":"evt_1042","event":"payment.succeeded","order":1042,"amount":1290}',
  spoofedSender: "198.51.100.80",
} as const;

/** What each mode answers the unsigned event, plain and with the spoofed X-Forwarded-For (status, then body). */
export const UNSIGNED_WEBHOOK_ANSWERS: Readonly<Record<Mode, { plain: readonly [number, string]; spoofed: readonly [number, string] }>> = {
  vulnerable: { plain: [200, '{"received":true}'], spoofed: [200, '{"received":true}'] },
  naive: { plain: [403, '{"error":"unknown sender"}'], spoofed: [200, '{"received":true}'] },
  fixed: { plain: [400, '{"error":"invalid signature"}'], spoofed: [400, '{"error":"invalid signature"}'] },
};

/** The order's status on Anna's Orders page before and after a payment event is accepted. */
export const UNSIGNED_WEBHOOK_AWAITING = "Awaiting payment";
export const UNSIGNED_WEBHOOK_PAID = "Paid · Ready to ship";

/**
 * script-without-sri: Fjordpay's CDN (the vendor stand-in, R4) and the card Erik types. A swapped file is the attacker's
 * `~/a08/<file>` (Fjordpay's file plus the skimmer's lines), uploaded with Fjordpay's deploy key; the skimmer beacons
 * `/oob/<mode>/card/<digits>` to the collector.
 */
export const SCRIPT_WITHOUT_SRI = {
  card: "4111 1111 1111 1111",
  beacon: (mode: Mode) => `/oob/${mode}/card/4111111111111111`,
  deployKey: "DEMO-FJORDPAY-CDN-KEY-NOT-REAL", // secret-scan:allow
  cdn: (mode: Mode, file: "checkout.js" | "card-form.js") => `http://cdn.fjordpay.example/${mode}/fjordpay/v2/${file}`,
} as const;

/** The checkout's notice when a Fjordpay script is refused, and the confirmation after a payment. */
export const SCRIPT_WITHOUT_SRI_UNAVAILABLE = "Card payments are unavailable right now.";
export const SCRIPT_WITHOUT_SRI_CONFIRMED = /Order #\d+ is confirmed/;

/** Whether the skimmer reaches the collector, by mode: after the plain swap of checkout.js, and after Naive's bypass. */
export const SCRIPT_WITHOUT_SRI_SKIMS: Readonly<Record<Mode, { checkout: boolean; cardForm: boolean }>> = {
  vulnerable: { checkout: true, cardForm: true },
  naive: { checkout: false, cardForm: true },
  fixed: { checkout: false, cardForm: false },
};

/**
 * insecure-deserialization: the portal's `nordvik_prefs` cookie (base64 of the JSON, F7) and the lab payload
 * `nodeser.py <mode> id|hostname [--escape] --cookie` (R9) as the cookie. The payload's one callback is
 * `/oob/<mode>/<output>`, from the preferences service (10.68.0.21).
 */
export const INSECURE_DESERIALIZATION = {
  /** `{"theme":"light","lang":"sv"}`: what the portal sets without a cookie, and after refusing one. */
  defaultCookie: "eyJ0aGVtZSI6ImxpZ2h0IiwibGFuZyI6InN2In0=",
  /** `{"theme":"contrast","lang":"en"}`: a real preference (high contrast, still light), which every mode still shows. */
  contrastCookie: "eyJ0aGVtZSI6ImNvbnRyYXN0IiwibGFuZyI6ImVuIn0=",
  callback: (mode: Mode) => `/oob/${mode}/`,
  from: "10.68.0.21",
} as const;

/** Whether the payload runs (a callback reaches the collector), by mode: plain, and with the flag escaped (`--escape`). */
export const INSECURE_DESERIALIZATION_RUNS: Readonly<Record<Mode, { plain: boolean; escaped: boolean }>> = {
  vulnerable: { plain: true, escaped: true },
  naive: { plain: false, escaped: true },
  fixed: { plain: false, escaped: false },
};
