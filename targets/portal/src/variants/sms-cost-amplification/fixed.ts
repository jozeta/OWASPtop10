// Fixed: the limits are on what the money is spent on, counted by the server. At most three codes per customer name in
// fifteen minutes (counted for every name asked for, so a name nobody has is limited the same way and the 429 says
// nothing about who exists), and a daily budget of twenty for the whole sign-in feature; no header the caller writes
// takes part.
import type { SmsPolicy } from "./sms.ts";

const PER_CUSTOMER = 3;
const WINDOW_MINUTES = 15;
const DAILY_BUDGET = 20;

export const policy: SmsPolicy = {
  mayText: async (_req, customer, sent) => (await sent.byCustomer(customer, WINDOW_MINUTES)) < PER_CUSTOMER && (await sent.today()) < DAILY_BUDGET,
};
