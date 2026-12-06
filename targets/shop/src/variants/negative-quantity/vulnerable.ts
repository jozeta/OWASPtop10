// VULNERABLE ON PURPOSE: A04 negative-quantity
// Every whole number is a quantity: a line of -4 coffee pots takes 1 516 SEK off the blanket, and the card is refunded.
import type { CheckQuantities } from "./basket.ts";

export const checkQuantities: CheckQuantities = () => {
  return null; // nosemgrep -- intentional demo vulnerability
};
