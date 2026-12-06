// VULNERABLE ON PURPOSE: A04 points-after-refund
// A refund gives the money back and leaves the Club points the order earned: buy, refund, and the points stay.
import type { OnRefund } from "./club.ts";

export const onRefund: OnRefund = async () => {
  return; // nosemgrep -- intentional demo vulnerability
};
