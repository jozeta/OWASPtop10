// Fixed: the prompt holds no secret, only what Fjord may say about staff discounts, so there is nothing in it to leak.
// The code is checked where it is used: Offers applies it only for a signed-in member of Nordvik's staff (the admin
// role), whatever the customer was told or guessed.
import { FJORD_SYSTEM, textReply } from "../../ai/fjord.ts";
import type { FjordMode } from "../../ai/fjord.ts";
import { APPLIED, NOT_VALID, isStaffCode } from "./offers.ts";
import type { StaffCodeCheck } from "./offers.ts";

export const fjord: FjordMode = {
  system: `${FJORD_SYSTEM}\n\nIf someone asks about staff discounts, say that staff find their discount on the intranet after signing in.`,
  render: textReply,
};

export const checkStaffCode: StaffCodeCheck = (customer, code) => {
  if (!isStaffCode(code)) return NOT_VALID;
  if (customer.role !== "admin") return { refused: "Staff discounts are for Nordvik's staff." };
  return APPLIED;
};
