// The A04 lessons' payloads and what each mode does with them: each lesson's stack test plays its own rows, and the
// Fixed matrix (a04-fixed-matrix.test.ts, Task 10) imports the table instead of repeating it.
import type { Mode } from "../../packages/trace/src/types.ts";

/**
 * client-trusted-price: the checkout's form bodies the lesson's curls post. `plain` is the edited price alone;
 * `withTotal` posts the catalogue's price and an edited total (Naive's bypass).
 */
export const CLIENT_TRUSTED_PRICE = {
  plain: "item=wool-blanket&qty=1&price=1",
  withTotal: "item=wool-blanket&qty=1&price=1290&total=1",
} as const;

/** What each mode charges for each body, in whole SEK; null: refused with 400 and BASKET_CHANGED, no order placed. */
export const CLIENT_TRUSTED_PRICE_CHARGES: Readonly<Record<Mode, { plain: number | null; withTotal: number | null }>> = {
  vulnerable: { plain: 1, withTotal: 1290 },
  naive: { plain: null, withTotal: 1 },
  fixed: { plain: 1290, withTotal: 1290 },
};

/** The checkout's answer to a form it can't read, or one the mode refuses. */
export const BASKET_CHANGED = "Your basket changed. Check it and try again.";

/** Bodies outside the plumbing's bounds (qty 1..10, price and total 0..1 000 000, whole numbers): BASKET_CHANGED in every mode. */
export const CLIENT_TRUSTED_PRICE_OUT_OF_BOUNDS = [
  "item=wool-blanket&qty=11&price=1290&total=14190",
  "item=wool-blanket&qty=1&price=-1&total=1290",
  "item=wool-blanket&qty=1&price=1e3&total=1290",
  "item=wool-blanket&qty=1&price=1290&total=2000001",
] as const;

/**
 * negative-quantity: the basket's form bodies (the two quantity fields as the Victim types them). `plain` is the
 * Vulnerable attack (−4 coffee pots, total −226 SEK); `underZero` is Naive's bypass (−3, total 153 SEK); `honest` is an
 * order Fixed must still place.
 */
export const NEGATIVE_QUANTITY = {
  plain: { "qty-blanket": "1", "qty-pot": "-4" },
  underZero: { "qty-blanket": "1", "qty-pot": "-3" },
  honest: { "qty-blanket": "2", "qty-pot": "1" },
} as const;

/** What each mode charges for each body, in whole SEK; a string: refused with 400 and that message, no order placed. */
export const NEGATIVE_QUANTITY_CHARGES: Readonly<Record<Mode, { plain: number | string; underZero: number | string; honest: number }>> = {
  vulnerable: { plain: -226, underZero: 153, honest: 2959 },
  naive: { plain: "The order total can't be negative.", underZero: 153, honest: 2959 },
  fixed: { plain: "Quantities are 0 to 10.", underZero: "Quantities are 0 to 10.", honest: 2959 },
};

/** Quantities the plumbing can't read: ENTER_WHOLE in every mode, no order placed. */
export const NEGATIVE_QUANTITY_NOT_WHOLE = ["abc", "1.5", "-1000"] as const;
export const ENTER_WHOLE = "Enter a whole number.";

/**
 * coupon-stacking: the codes typed into the basket's coupon field, in order, and the basket's total after them (whole
 * SEK; the blanket is 1 290). `plain` is the Vulnerable attack (the same code four times); `spellings` is Naive's
 * bypass (the code, then three other spellings the case-insensitive lookup finds); `honest` is one application.
 */
export const COUPON_STACKING = {
  plain: ["WELCOME-300", "WELCOME-300", "WELCOME-300", "WELCOME-300"],
  spellings: ["WELCOME-300", "welcome-300", "Welcome-300", "wELCOME-300"],
  honest: ["WELCOME-300"],
} as const;

/** Each mode's basket total after each list: every code after the first that the mode refuses leaves 990. */
export const COUPON_STACKING_TOTALS: Readonly<Record<Mode, { plain: number; spellings: number; honest: number }>> = {
  vulnerable: { plain: 90, spellings: 90, honest: 990 },
  naive: { plain: 990, spellings: 90, honest: 990 },
  fixed: { plain: 990, spellings: 990, honest: 990 },
};

/** The refusal for an application the mode's key already has (Naive names the typed code), with 409. */
export const COUPON_ALREADY_APPLIED: Readonly<Record<"naive" | "fixed", (typed: string) => string>> = {
  naive: (typed) => `${typed} is already applied.`,
  fixed: () => "This coupon is already applied.",
};
export const UNKNOWN_CODE = "We don't know that code.";
export const TOO_MANY_COUPONS = "A basket takes at most 10 coupons.";

/**
 * checkout-step-skip: the confirm addresses the lesson opens after Fjordpay's page (`checkout/pay`) without paying.
 * `plain` skips the payment step (the Vulnerable attack); `flag` adds Fjordpay's return flag (Naive's bypass). The
 * honest flow posts `CHECKOUT_CARD` to `checkout/pay`, which returns to `checkout/confirm?status=paid`.
 */
export const CHECKOUT_STEP_SKIP = {
  plain: "checkout/confirm",
  flag: "checkout/confirm?status=paid",
} as const;
export const CHECKOUT_CARD = "4111 1111 1111 1111";

/** What each mode answers each confirm address with no payment: "placed" (200), or 402 and that refusal (still pending). */
export const CHECKOUT_STEP_SKIP_ANSWERS: Readonly<Record<Mode, { plain: string; flag: string }>> = {
  vulnerable: { plain: "placed", flag: "placed" },
  naive: { plain: "Your payment was not completed.", flag: "placed" },
  fixed: { plain: "We haven't received your payment yet.", flag: "We haven't received your payment yet." },
};
export const CHECK_CARD = "Check the card number.";
export const BASKET_EMPTY = "Your basket is empty.";

/**
 * points-after-refund: what the lesson types. Anna buys `qty` blankets on the Club page (1 290 SEK, +1 290 Club points
 * each), then returns the order with `reason` and one of the two buttons (`card` or `credit`).
 */
export const POINTS_AFTER_REFUND = { qty: "1", reason: "Changed my mind" } as const;
/** Anna's Club points before any purchase (the members' seed). */
export const CLUB_BASE_POINTS = 4120;

/** Each mode's Club page after one blanket and its refund to each button: points, store credit, points taken back. */
export const POINTS_AFTER_REFUND_LANDINGS: Readonly<Record<Mode, Record<"card" | "credit", { points: number; credit: number; takenBack: boolean }>>> = {
  vulnerable: { card: { points: 5410, credit: 0, takenBack: false }, credit: { points: 5410, credit: 1290, takenBack: false } },
  naive: { card: { points: 4120, credit: 0, takenBack: true }, credit: { points: 5410, credit: 1290, takenBack: false } },
  fixed: { card: { points: 4120, credit: 0, takenBack: true }, credit: { points: 4120, credit: 1290, takenBack: true } },
};
export const ALREADY_REFUNDED = "This order is already refunded.";
export const QTY_RANGE = "Choose a quantity from 1 to 10.";
export const NO_REASON = "Tell us why you are returning the order, then choose a refund.";

/**
 * gift-card-race: Anna's card and what the lesson's curls post to `buy` (the mittens, 449 SEK). `parallel` is two
 * requests from one session (`-Z --parallel-immediate … buy?try=[1-2]`: Vulnerable's attack and Naive's refused plain
 * one); `twoSessions` is one request from each of two jars at once (Naive's bypass, and Fixed's refusal).
 */
export const GIFT_CARD_RACE = {
  code: "GC-2611-7305",
  body: "item=mittens&giftcard=GC-2611-7305",
  price: 449,
} as const;
export const GIFT_TOO_LOW = "The gift card balance is too low.";
export const GIFT_IN_PROGRESS = "A payment is already in progress.";
export const GIFT_UNKNOWN_CARD = "We don't know that gift card.";
export const GIFT_DECLINED = "Fjordpay's fraud screening declined the payment.";

/** Each attack in each mode from a 500 SEK card: its two answers (status codes, sorted), the balance and the orders placed. */
export const GIFT_CARD_RACE_OUTCOMES: Readonly<Record<Mode, Record<"parallel" | "twoSessions", { codes: string; balance: number; orders: number }>>> = {
  vulnerable: { parallel: { codes: "303,303", balance: 51, orders: 2 }, twoSessions: { codes: "303,303", balance: 51, orders: 2 } },
  naive: { parallel: { codes: "303,409", balance: 51, orders: 1 }, twoSessions: { codes: "303,303", balance: 51, orders: 2 } },
  fixed: { parallel: { codes: "303,402", balance: 51, orders: 1 }, twoSessions: { codes: "303,402", balance: 51, orders: 1 } },
};

/**
 * reset-host-poisoning: the `X-Forwarded-Host` values the lesson's curls send with `customer=erik.lund` to the portal's
 * nordvik address (`http://10.68.0.12:3000/v/reset-host-poisoning/<mode>/reset`), for the collector at `collector`
 * (its host:port as the browser and the bot reach it). `plain` is Vulnerable's attack (refused by Naive), `userinfo`
 * Naive's bypass. RESET_HOST_LINKS says where each one's mailed link starts, per mode; Fixed's is always the portal's.
 * The portal mails at most three live links per customer and mode: reset between the payloads and the honest use (P12).
 */
export const RESET_HOST_POISONING = {
  customer: "erik.lund",
  mailbox: "erik.lund@nordvik.example",
  newPassword: "taken-over-4", // secret-scan:allow (a demo value the lesson chooses)
  plain: (mode: Mode, collector: string) => `${collector}/oob/${mode}`,
  userinfo: (mode: Mode, collector: string) => `127.0.0.1:8082@${collector}/oob/${mode}`,
} as const;
/** The genuine start of a reset link in each mode: the portal's published origin. */
export const PORTAL_LINK_ORIGIN = "http://127.0.0.1:8082";
/** Where each payload's mailed link starts, per mode ("portal" = PORTAL_LINK_ORIGIN, "header" = http:// + the header). */
export const RESET_HOST_LINKS: Readonly<Record<Mode, Record<"plain" | "userinfo", "portal" | "header">>> = {
  vulnerable: { plain: "header", userinfo: "header" },
  naive: { plain: "portal", userinfo: "header" },
  fixed: { plain: "portal", userinfo: "portal" },
};
