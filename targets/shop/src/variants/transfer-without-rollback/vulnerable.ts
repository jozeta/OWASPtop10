// VULNERABLE ON PURPOSE: A10:2025 transfer-without-rollback
// Moving store credit to the gift card is two writes on the pool, with no transaction: the card is credited first,
// then the store credit is debited. When the debit fails (the CHECK refuses a balance below zero, or the message is
// longer than its column), the error goes up to the page and the card keeps the credit.
import type { MoveToGiftCard } from "./credit.ts";

export const moveToGiftCard: MoveToGiftCard = async (store, amount, memo) => {
  await store.creditCard(amount); // nosemgrep -- intentional demo vulnerability
  await store.debitCredit(amount, memo);
};
