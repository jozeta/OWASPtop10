// VULNERABLE ON PURPOSE: A04 checkout-step-skip
// The confirm step places the pending order without asking whether it was paid: the flow "always" arrives here from
// Fjordpay's page, so a customer who opens checkout/confirm directly gets the order for nothing.
import type { ConfirmPayment } from "./checkout.ts";

export const confirmPayment: ConfirmPayment = async () => {
  return true; // nosemgrep -- intentional demo vulnerability
};
