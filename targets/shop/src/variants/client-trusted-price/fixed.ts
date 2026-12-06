// A04 client-trusted-price, fixed: the server prices the order. The unit price is the catalogue's and the charge is
// that price times the quantity; a posted price or total is never read.
import type { ChargeFor } from "./checkout.ts";

export const chargeFor: ChargeFor = (form, item) => {
  return { unitPrice: item.price, charged: item.price * form.qty };
};
