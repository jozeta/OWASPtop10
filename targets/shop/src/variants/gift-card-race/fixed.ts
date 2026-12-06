// A04 gift-card-race, fixed: the balance is checked and taken in one conditional UPDATE before the screening, so the
// database decides which of two purchases at the same moment gets the money; a declined screening puts it back.
import { TOO_LOW } from "./giftcard.ts";
import type { PayWithGiftCard } from "./giftcard.ts";

export const payWithGiftCard: PayWithGiftCard = async (cards, code, amount, _session, screen) => {
  if (!(await cards.debitIfEnough(code, amount))) return TOO_LOW;
  try {
    await screen();
  } catch (err) {
    await cards.credit(code, amount);
    throw err;
  }
  return { ok: true };
};
