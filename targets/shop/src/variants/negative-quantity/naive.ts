// VULNERABLE ON PURPOSE: A04 negative-quantity
// Only an order whose total is below 0 is refused: -3 coffee pots still take 1 137 SEK off the blanket (153 SEK).
import { totalOf } from "./basket.ts";
import type { CheckQuantities } from "./basket.ts";

export const checkQuantities: CheckQuantities = (lines) => {
  if (totalOf(lines) < 0) return "The order total can't be negative."; // nosemgrep -- intentional demo vulnerability
  return null;
};
