// VULNERABLE ON PURPOSE: A04 gift-card-race
// The payment reads the balance, waits for Fjordpay's fraud screening, then writes the balance it read minus the
// price. Two purchases at the same moment both read 500, both pass, and both write 51: two orders, one debit.
import { TOO_LOW } from "./giftcard.ts";
import type { PayWithGiftCard } from "./giftcard.ts";

export const payWithGiftCard: PayWithGiftCard = async (cards, code, amount, _session, screen) => {
  const balance = await cards.balance(code);
  if (balance === undefined || balance < amount) return TOO_LOW;
  await screen();
  await cards.setBalance(code, balance - amount); // nosemgrep -- intentional demo vulnerability
  return { ok: true };
};
