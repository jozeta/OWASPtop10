// A04 negative-quantity, fixed: each quantity is checked against what a customer can order, 0 to 10 of an item,
// so no line can be negative and pay for another.
import type { CheckQuantities } from "./basket.ts";

export const checkQuantities: CheckQuantities = (lines) => {
  if (!lines.every((l) => l.qty >= 0 && l.qty <= 10)) return "Quantities are 0 to 10.";
  return null;
};
