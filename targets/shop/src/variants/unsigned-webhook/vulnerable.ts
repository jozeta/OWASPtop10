// VULNERABLE ON PURPOSE: A08 unsigned-webhook
// The payment webhook believes any POST: whoever sends {"event":"payment.succeeded"} for an order gets it marked paid.
// Nothing proves the event came from Fjordpay, so a customer's own curl pays for their order.
import type { Request } from "express";
import type { Verdict } from "./orders.ts";
import { INVALID_EVENT, ordersWith, parseEvent } from "./orders.ts";

export function acceptWebhook(_req: Request, rawBody: Buffer): Verdict {
  const event = parseEvent(rawBody); // nosemgrep -- intentional demo vulnerability
  return event ? { ok: true, event } : INVALID_EVENT;
}

export const vulnerable = ordersWith({ acceptWebhook });
