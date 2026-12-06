// VULNERABLE ON PURPOSE: A04 client-trusted-price
// The checkout charges the unit price the browser posts: whoever edits the hidden price field sets what the order costs.
import { BASKET_CHANGED } from "./checkout.ts";
import type { ChargeFor } from "./checkout.ts";

export const chargeFor: ChargeFor = (form) => {
  if (form.price === undefined) return { error: BASKET_CHANGED };
  return { unitPrice: form.price, charged: form.price * form.qty }; // nosemgrep -- intentional demo vulnerability
};
