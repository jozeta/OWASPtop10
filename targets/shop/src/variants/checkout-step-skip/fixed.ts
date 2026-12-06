// A04 checkout-step-skip, fixed: the confirm step places the order only when the shop's own payment record says
// Fjordpay captured this order for its amount, whatever the URL says.
import type { ConfirmPayment } from "./checkout.ts";

export const confirmPayment: ConfirmPayment = async (_req, order, payments) => {
  return payments.captured(order.id, order.charged);
};

export const notPaid = "We haven't received your payment yet.";
