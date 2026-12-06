// A04 coupon-stacking, fixed: a coupon is applied under its own id, however its code was typed, so the basket's
// unique key lets each coupon in once.
import type { CouponKey } from "./basket.ts";

export const couponKey: CouponKey = (_typed, coupon) => {
  return `coupon:${coupon.id}`;
};
