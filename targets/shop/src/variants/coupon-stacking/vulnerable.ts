// VULNERABLE ON PURPOSE: A04 coupon-stacking
// Each request is a new application: the key is random, so WELCOME-300 typed four times takes 1 200 SEK off.
import { randomUUID } from "node:crypto";
import type { CouponKey } from "./basket.ts";

export const couponKey: CouponKey = () => {
  return randomUUID(); // nosemgrep -- intentional demo vulnerability
};
