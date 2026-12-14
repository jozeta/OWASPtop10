// A10:2025 transfer-without-rollback, fixed: both writes run in one transaction on one connection. Any error rolls
// both back and is logged with its code, and the customer is told nothing was moved.
import { TransferRefused } from "./credit.ts";
import type { MoveToGiftCard } from "./credit.ts";

export const moveToGiftCard: MoveToGiftCard = async (store, amount, memo) => {
  const tx = await store.session();
  try {
    await tx.begin();
    await tx.creditCard(amount);
    await tx.debitCredit(amount, memo);
    await tx.commit();
  } catch (err) {
    try {
      await tx.rollback();
    } catch {
      tx.discard(); // the transaction may still be open: never pool this connection
    }
    const code = (err as { code?: unknown } | null)?.code ?? "error";
    console.error(`credit: transfer rolled back (${String(code)})`);
    throw new TransferRefused("nothing-moved");
  } finally {
    tx.release();
  }
};
