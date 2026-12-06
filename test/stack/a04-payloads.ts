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
