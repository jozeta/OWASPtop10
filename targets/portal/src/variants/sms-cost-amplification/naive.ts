// VULNERABLE ON PURPOSE: API4:2023 sms-cost-amplification
// The naive fix limits codes per client address: five a minute. The client is req.ip as the API's app reads it, and
// with trust proxy on (set "for the load balancer") Express takes it from the X-Forwarded-For header the caller writes,
// so a new header value each time is a new client.
import type { SmsPolicy } from "./sms.ts";

export const policy: SmsPolicy = {
  configure(api) {
    // We sit behind a load balancer: take the client's address from X-Forwarded-For.
    api.set("trust proxy", true); // nosemgrep -- intentional demo vulnerability
  },
  mayText: async ({ client }, sent) => (await sent.byClient(client, 1)) < 5, // nosemgrep -- intentional demo vulnerability
};
