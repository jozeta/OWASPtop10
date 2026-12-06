// VULNERABLE ON PURPOSE: A04 client-trusted-price
// The line's price now comes from the catalogue, but the card is charged the total the browser posts: an edited
// total field (price=1290&total=1) still sets what the order costs.
import { BASKET_CHANGED } from "./checkout.ts";
import type { ChargeFor } from "./checkout.ts";

export const chargeFor: ChargeFor = (form, item) => {
  if (form.total === undefined) return { error: BASKET_CHANGED };
  return { unitPrice: item.price, charged: form.total }; // nosemgrep -- intentional demo vulnerability
};
