// VULNERABLE ON PURPOSE: API4:2023 sms-cost-amplification
// Anyone, signed out, may have a sign-in code texted to any customer, as often as they like: nothing limits the sends,
// and Fjordtext bills Nordvik 0.89 SEK for every one.
import type { SmsPolicy } from "./sms.ts";

export const policy: SmsPolicy = {
  // Codes are cheap, and customers who don't get one call support.
  mayText: async () => true, // nosemgrep -- intentional demo vulnerability
};
