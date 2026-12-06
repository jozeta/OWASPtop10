// Fjordpay's fraud screening for A04 (R9): the call the shop makes before it takes a gift card payment, which
// answers in about half a second. Lab plumbing, outside every Fix diff: SCREEN_MS is the window gift-card-race's
// Vulnerable and Naive leave between reading the balance and writing it.
//
// A loopback-only test hook (Review Focus 3) makes the next screening decline, so a test can prove Fixed credits
// the card back and Naive's lock is released when the screening throws. Through the gateway the peer is never
// loopback, so the room can't reach it.
import { setTimeout as sleep } from "node:timers/promises";
import type { Request, Response } from "express";

/** How long Fjordpay's screening takes, in milliseconds. */
export const SCREEN_MS = 600;

/** Fjordpay declined the order. */
export class ScreeningDeclined extends Error {
  constructor() {
    super("Fjordpay's fraud screening declined the payment.");
    this.name = "ScreeningDeclined";
  }
}

// Process-wide, not per mode or lesson: one armed decline hits whichever screening starts next in the shop. Every
// test that arms it (POST) must disarm it (DELETE) in a `finally`, and resetA04Shop disarms it too.
let declineNext = false;

/** Screens an order: resolves after SCREEN_MS, or rejects with ScreeningDeclined when the test hook armed a decline. */
export async function screenOrder(): Promise<void> {
  // The screening that starts after the hook is the one that declines, whatever finishes first.
  const decline = declineNext;
  declineNext = false;
  await sleep(SCREEN_MS);
  if (decline) throw new ScreeningDeclined();
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * `POST /__test/a04/screening-fails` arms one decline, `DELETE` disarms it (the tests' reset). Loopback only, like
 * A08's signing hooks: anyone else gets the shop's plain 404.
 */
export function screeningHook(req: Request, res: Response): void {
  if (!LOOPBACK.has(req.socket.remoteAddress ?? "")) {
    res.status(404).type("text").send("Not found");
    return;
  }
  declineNext = req.method === "POST";
  res.type("text").send("ok");
}
