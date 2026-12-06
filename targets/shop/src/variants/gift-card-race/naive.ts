// VULNERABLE ON PURPOSE: A04 gift-card-race
// The double-click fix: one payment at a time per session. The balance is still read, screened and written back, so
// two sessions (two browsers, two cookie jars) still pay with the same 500 twice.
import { TOO_LOW } from "./giftcard.ts";
import type { PayWithGiftCard } from "./giftcard.ts";

const paying = new Set<string>();

export const payWithGiftCard: PayWithGiftCard = async (cards, code, amount, session, screen) => {
  if (paying.has(session)) return { ok: false, status: 409, message: "A payment is already in progress." }; // nosemgrep -- intentional demo vulnerability
  paying.add(session);
  try {
    const balance = await cards.balance(code);
    if (balance === undefined || balance < amount) return TOO_LOW;
    await screen();
    await cards.setBalance(code, balance - amount); // nosemgrep -- intentional demo vulnerability
    return { ok: true };
  } finally {
    paying.delete(session);
  }
};
