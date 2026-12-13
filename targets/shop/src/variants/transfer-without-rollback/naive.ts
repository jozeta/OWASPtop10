// VULNERABLE ON PURPOSE: A10:2025 transfer-without-rollback
// The naive fix undoes the card's credit when the debit fails the way the team saw it fail: not enough store credit.
// Any other error (a message longer than its column) still goes up with the card credited.
import { CHECK_VIOLATED, TransferRefused } from "./credit.ts";
import type { MoveToGiftCard } from "./credit.ts";

export const moveToGiftCard: MoveToGiftCard = async (store, amount, memo) => {
  await store.creditCard(amount); // nosemgrep -- intentional demo vulnerability
  try {
    await store.debitCredit(amount, memo);
  } catch (err) {
    if ((err as { code?: unknown }).code === CHECK_VIOLATED) {
      await store.undoCardCredit(amount);
      throw new TransferRefused("not-enough");
    }
    throw err; // nosemgrep -- intentional demo vulnerability
  }
};
