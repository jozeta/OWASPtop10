// Fixed: the limits are on what the money is spent on, counted by the server. At most three codes per customer in fifteen
// minutes, and a daily budget of twenty texts for the whole sign-in feature; no header the caller writes takes part.
import type { SmsPolicy } from "./sms.ts";

const PER_CUSTOMER = 3;
const WINDOW_MINUTES = 15;
const DAILY_BUDGET = 20;

export const policy: SmsPolicy = {
  mayText: async (_req, id, sent) => (await sent.byCustomer(id, WINDOW_MINUTES)) < PER_CUSTOMER && (await sent.today()) < DAILY_BUDGET,
};
