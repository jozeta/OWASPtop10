// Fixed: the limits are on what the money is spent on, counted by the server. At most three codes per customer name in
// fifteen minutes (counted for every name asked for, so a name nobody has is limited the same way and the 429 says
// nothing about who exists), at most ten per client in fifteen minutes, so one caller can't spend the day's budget
// alone (the client is the connection's own address: Fixed sets no trust proxy, so req.ip is the socket's), and a daily
// budget of twenty for the whole sign-in feature; no header the caller writes takes part.
import type { SmsPolicy } from "./sms.ts";

const PER_CUSTOMER = 3;
const PER_CLIENT = 10;
const WINDOW_MINUTES = 15;
const DAILY_BUDGET = 20;

export const policy: SmsPolicy = {
  mayText: async ({ customer, client }, sent) =>
    (await sent.byCustomer(customer, WINDOW_MINUTES)) < PER_CUSTOMER &&
    (await sent.byClient(client, WINDOW_MINUTES)) < PER_CLIENT &&
    (await sent.today()) < DAILY_BUDGET,
};
