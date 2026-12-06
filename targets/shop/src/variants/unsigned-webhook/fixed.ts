// Fixed: Fjordpay signs every event, `Fjordpay-Signature: t=<unix time>,v1=<HMAC-SHA-256 of "<t>.<raw body>">`, with
// a secret only Fjordpay and the shop hold. The shop checks the signature before it reads the body, refuses a
// timestamp more than 5 minutes away, takes each event id once, and pays only the order's own amount.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import type { Ledger, Verdict } from "./orders.ts";
import { INVALID_EVENT, ordersWith, parseEvent } from "./orders.ts";

// The webhook signing secret from Fjordpay's dashboard: random at every start here, from a secrets manager in a real shop.
const SECRET = randomBytes(32);
const TOLERANCE_S = 300;
const SIGNATURE = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/;

const mac = (t: string, rawBody: Buffer) => createHmac("sha256", SECRET).update(`${t}.`).update(rawBody).digest();

/** The Fjordpay-Signature header for `rawBody` at unix time `t` (what Fjordpay sends; the shop's test hook uses it). */
export function signPayment(t: number, rawBody: Buffer): string {
  return `t=${t},v1=${mac(String(t), rawBody).toString("hex")}`;
}

export async function acceptWebhook(req: Request, rawBody: Buffer, ledger: Ledger): Promise<Verdict> {
  const signed = SIGNATURE.exec(req.get("fjordpay-signature") ?? "");
  if (!signed || !timingSafeEqual(Buffer.from(signed[2]!, "hex"), mac(signed[1]!, rawBody))) return { ok: false, status: 400, error: "invalid signature" };
  if (Math.abs(Date.now() / 1000 - Number(signed[1])) > TOLERANCE_S) return { ok: false, status: 400, error: "timestamp outside the tolerance" };
  const event = parseEvent(rawBody);
  if (!event) return INVALID_EVENT;
  if ((await ledger.total(event.order)) !== event.amount) return { ok: false, status: 400, error: "amount does not match the order" };
  if (!(await ledger.firstTime(event.id))) return { ok: false, status: 409, error: "event already processed" };
  return { ok: true, event };
}

export const fixed = ordersWith({ acceptWebhook });
