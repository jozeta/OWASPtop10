// VULNERABLE ON PURPOSE: A04 points-after-refund
// Only a refund to the card takes the order's points back: store credit "stays with us", so a refund as store credit
// keeps the points.
import type { OnRefund } from "./club.ts";

export const onRefund: OnRefund = async (order, to, points) => {
  if (to === "card") await points.revoke(order.points, `refund of order #${order.id}`); // nosemgrep -- intentional demo vulnerability
};
