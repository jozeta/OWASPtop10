// VULNERABLE ON PURPOSE: A04 checkout-step-skip
// The confirm step trusts the flag in Fjordpay's return URL: checkout/confirm alone is refused, and anyone who adds
// ?status=paid to the address gets the order without paying.
import type { ConfirmPayment } from "./checkout.ts";

export const confirmPayment: ConfirmPayment = async (req) => {
  return req.query["status"] === "paid"; // nosemgrep -- intentional demo vulnerability
};
