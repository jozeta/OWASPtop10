// VULNERABLE ON PURPOSE: A04 coupon-stacking
// The key is the code as typed, compared byte for byte, while the lookup ignores case: welcome-300, Welcome-300 and
// wELCOME-300 are each one more application of WELCOME-300.
import type { CouponKey } from "./basket.ts";

export const couponKey: CouponKey = (typed) => {
  return typed; // nosemgrep -- intentional demo vulnerability
};

export const alreadyApplied = (typed: string): string => `${typed} is already applied.`;
