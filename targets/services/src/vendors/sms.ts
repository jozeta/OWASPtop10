// Fjordtext SMS (API4:2023 sms-cost-amplification), at Host api.fjordtext.example on the vendor stand-in: the paid SMS
// provider Nordvik's portal texts its sign-in codes through. Ordinary code: `POST /v1/<mode>/messages` sends a text
// and prices it (0.89 SEK); its 201 is the receipt the portal records, and the portal's back office bills Messaging
// costs from those receipts (Ruling CR-1). One sending limit per lesson mode, so the three modes never share one.
// The lab's bounds: only the provider's clients' addresses (the portal, 10.68.0.12), only with its API key, at most
// 500 messages per mode in any 10 minutes (a 429 past it, so a limit spent in one run is back for the next), 2 KiB per
// request, state in memory, emptied by `reset()`. It keeps when it sent, never to whom or what a text said: the
// portal's sign-in codes are in the texts (P-F8).
import { timingSafeEqual } from "node:crypto";
import express from "express";
import type { NextFunction, Request, Response, Router } from "express";

export const SMS_HOST = "api.fjordtext.example";
/** Nordvik's API key at Fjordtext (a fake lab value). */
export const SMS_KEY = "DEMO-FJORDTEXT-KEY-NOT-REAL"; // secret-scan:allow
/** What one text costs, in öre. */
export const PRICE_ORE = 89;
/** The lab's bound on a mode's texts in any `WINDOW_MS`: past it, a send is a 429. */
export const MAX_PER_MODE = 500;
export const WINDOW_MS = 10 * 60_000;
export const MODES = ["vulnerable", "naive", "fixed"] as const;
type Mode = (typeof MODES)[number];
const MAX_BODY = 2 * 1024;
const MAX_TEXT = 160;
/** A Swedish mobile number in international form. */
const TO = /^\+46\d{9}$/;

/** Whether the Authorization header is exactly `Bearer <the API key>` (compared in constant time). */
export function hasSmsKey(header: string | undefined): boolean {
  const want = Buffer.from(`Bearer ${SMS_KEY}`);
  const got = Buffer.from(header ?? "");
  return got.length === want.length && timingSafeEqual(got, want);
}

const json = (res: Response, status: number, body: object) => res.status(status).type("application/json").send(`${JSON.stringify(body)}\n`);

/** A message to send, or null: a plain object with exactly `to` and `text`, each within bounds. */
function messageOf(body: unknown): { to: string; text: string } | null {
  if (typeof body !== "object" || body === null || Array.isArray(body) || Object.getPrototypeOf(body) !== Object.prototype) return null;
  const keys = Object.keys(body);
  if (keys.length !== 2 || !keys.includes("to") || !keys.includes("text")) return null;
  const { to, text } = body as Record<string, unknown>;
  if (typeof to !== "string" || !TO.test(to) || typeof text !== "string") return null;
  const length = [...text].length;
  return length >= 1 && length <= MAX_TEXT ? { to, text } : null;
}

interface Sent {
  /** Texts sent so far (the ids count them). */
  count: number;
  /** When each of the texts in the window went out, oldest first (at most MAX_PER_MODE). */
  times: number[];
}

export interface Sms {
  router: Router;
  /** Empties every mode's limit and starts the ids again. */
  reset(): void;
}

/** Fjordtext's API for the addresses in `clients` (any other gets 403 on every route). */
export function createSms(o: { clients: ReadonlySet<string>; now?: () => number }): Sms {
  const now = o.now ?? Date.now;
  const sent = new Map<Mode, Sent>();
  const reset = () => {
    for (const m of MODES) sent.set(m, { count: 0, times: [] });
  };
  reset();

  const router = express.Router({ caseSensitive: true, strict: true });
  router.use((req: Request, res: Response, next: NextFunction) => {
    if (!o.clients.has((req.socket.remoteAddress ?? "").replace(/^::ffff:/, ""))) return void json(res, 403, { error: "unknown client" });
    if (!hasSmsKey(req.headers.authorization)) {
      res.setHeader("WWW-Authenticate", 'Bearer realm="fjordtext"');
      return void json(res, 401, { error: "a valid API key is required" });
    }
    next();
  });
  for (const mode of MODES) {
    router.post(`/v1/${mode}/messages`, express.json({ type: () => true, limit: MAX_BODY, strict: false }), (req, res) => {
      const message = messageOf(req.body);
      if (!message) return void json(res, 400, { error: 'send {"to": "+46…", "text": "1 to 160 characters"}' });
      const s = sent.get(mode)!;
      const at = now();
      while (s.times.length > 0 && s.times[0]! <= at - WINDOW_MS) s.times.shift();
      if (s.times.length >= MAX_PER_MODE) return void json(res, 429, { error: `sending limit reached: ${MAX_PER_MODE} messages in ${WINDOW_MS / 60_000} minutes` });
      s.times.push(at);
      s.count++;
      json(res, 201, { id: `msg-${s.count}`, to: message.to, price_ore: PRICE_ORE });
    });
  }
  // A body that could not be read (malformed JSON, over 2 KiB).
  router.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    void _next;
    json(res, 400, { error: "bad request" });
  });
  return { router, reset };
}
