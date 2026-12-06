// A04 points-after-refund, fixed: every refund takes back the points the order earned, wherever the money goes.
import type { OnRefund } from "./club.ts";

export const onRefund: OnRefund = async (order, _to, points) => {
  await points.revoke(order.points, `refund of order #${order.id}`);
};
