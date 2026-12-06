// VULNERABLE ON PURPOSE: A08 unsigned-webhook
// Naive: only the addresses Fjordpay's docs publish may call the webhook. But the webhook's app trusts the proxy, so
// req.ip is the left-most X-Forwarded-For, which the caller writes: `-H 'X-Forwarded-For: 198.51.100.80'` passes.
import type { Express, Request } from "express";
import type { Verdict } from "./orders.ts";
import { INVALID_EVENT, ordersWith, parseEvent } from "./orders.ts";

const FJORDPAY_IPS = ["198.51.100.80"];

export function configure(hook: Express): void {
  hook.set("trust proxy", true); // nosemgrep -- intentional demo vulnerability
}

export function acceptWebhook(req: Request, rawBody: Buffer): Verdict {
  if (!FJORDPAY_IPS.includes(req.ip ?? "")) return { ok: false, status: 403, error: "unknown sender" }; // nosemgrep -- intentional demo vulnerability
  const event = parseEvent(rawBody);
  return event ? { ok: true, event } : INVALID_EVENT;
}

export const naive = ordersWith({ acceptWebhook, configure });
