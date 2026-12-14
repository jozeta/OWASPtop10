// Fjordtext SMS (API4:2023 sms-cost-amplification), at Host api.fjordtext.example on the vendor stand-in: the paid SMS
// provider Nordvik's portal texts its sign-in codes through. Ordinary code: `POST /v1/<mode>/messages` sends a text
// and bills it (0.89 SEK), `GET /v1/<mode>/usage` is the month's bill so far, which the portal's back office shows as
// Messaging costs. One bill per lesson mode, so the three modes never share one.
// The lab's bounds: only the provider's clients' addresses (the portal, 10.68.0.12), only with its API key, at most
// 500 messages per mode (a 429 past it), 2 KiB per request, state in memory, emptied by `reset()`. It keeps who got how
// many texts, never what a text said: the portal's sign-in codes are in the texts (P-F8).
import { timingSafeEqual } from "node:crypto";
import express from "express";
import type { NextFunction, Request, Response, Router } from "express";

export const SMS_HOST = "api.fjordtext.example";
/** Nordvik's API key at Fjordtext (a fake lab value). */
export const SMS_KEY = "DEMO-FJORDTEXT-KEY-NOT-REAL"; // secret-scan:allow
/** What one text costs, in öre. */
export const PRICE_ORE = 89;
/** The lab's bound on a mode's bill: past it, a send is a 429. */
export const MAX_PER_MODE = 500;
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

interface Bill {
  messages: number;
  /** Messages per number; never the texts. */
  recipients: Map<string, number>;
}

export interface Sms {
  router: Router;
  /** Empties every mode's bill. */
  reset(): void;
}

/** Fjordtext's API for the addresses in `clients` (any other gets 403 on every route). */
export function createSms(o: { clients: ReadonlySet<string> }): Sms {
  const bills = new Map<Mode, Bill>();
  const reset = () => {
    for (const m of MODES) bills.set(m, { messages: 0, recipients: new Map() });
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
    const bill = () => bills.get(mode)!;
    router.post(`/v1/${mode}/messages`, express.json({ type: () => true, limit: MAX_BODY, strict: false }), (req, res) => {
      const message = messageOf(req.body);
      if (!message) return void json(res, 400, { error: 'send {"to": "+46…", "text": "1 to 160 characters"}' });
      const b = bill();
      if (b.messages >= MAX_PER_MODE) return void json(res, 429, { error: "monthly message limit reached" });
      b.messages++;
      b.recipients.set(message.to, (b.recipients.get(message.to) ?? 0) + 1);
      json(res, 201, { id: `msg-${b.messages}`, to: message.to, price_ore: PRICE_ORE });
    });
    router.get(`/v1/${mode}/usage`, (_req, res) => {
      const b = bill();
      const recipients = [...b.recipients].map(([to, messages]) => ({ to, messages })).sort((x, y) => y.messages - x.messages || (x.to < y.to ? -1 : x.to > y.to ? 1 : 0));
      json(res, 200, { messages: b.messages, cost_ore: b.messages * PRICE_ORE, limit: MAX_PER_MODE, recipients });
    });
  }
  // A body that could not be read (malformed JSON, over 2 KiB).
  router.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    void _next;
    json(res, 400, { error: "bad request" });
  });
  return { router, reset };
}
