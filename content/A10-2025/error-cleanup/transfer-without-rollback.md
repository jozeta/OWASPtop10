---
id: transfer-without-rollback
category: A10-2025
vulnerability: Cleanup on error
title: A transfer that half-happens when it fails
target: shop
entry: login
modes: vulnerable, naive, fixed
order: 30
cwe: CWE-460
severity: 3
severity_reason: Any customer mints money onto a gift card from store credit they never spend
reset-before: true
copy: 3
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-3-field: amount
guide-3-submit: default
guide-4-field: customer
guide-5-field: secret
guide-5-submit: default
guide-6-field: amount
guide-6-submit: default
guide-7-field: amount
guide-8-field: memo
guide-8-submit: default
guide-9-field: customer
guide-10-field: secret
guide-10-submit: default
guide-11-field: amount
guide-11-submit: default
guide-12-field: amount
guide-13-field: memo
guide-13-submit: default
guide-1-why: Anna Berg is an ordinary customer of the shop. She signs in in her own browser.
guide-2-why: Her password. The shop opens her Store credit page: 500 SEK of store credit and her gift card at 0 SEK.
guide-3-why: Ten times the credit she has. The card is credited first, then the debit fails the database's check, and nothing puts the card back: 5 000 SEK on it.
guide-4-why: The team's fix: when the debit fails for lack of credit, undo the card's credit. Naive's balances are their own; Anna signs in again.
guide-5-why: The same password: Naive's Store credit page, 500 SEK and a card at 0 SEK.
guide-6-why: The same 5 000 SEK: the debit fails the check, Naive takes the credit back off the card and says there isn't enough.
guide-7-why: An amount she has: 500 SEK, so the check passes this time.
guide-8-why: A birthday message longer than the 40 characters its column holds. The debit fails on the message, an error Naive didn't plan for: the card keeps 500 SEK and so does the store credit.
guide-9-why: Fixed's balances are their own too. Sign in once more.
guide-10-why: And the password.
guide-11-why: 5 000 SEK on Fixed: both writes are one transaction, the debit fails, the rollback takes the card's credit back.
guide-12-why: The amount she has, as on Naive.
guide-13-why: The long message: the debit fails again, and the rollback undoes the credit whatever the error was. Card 0 SEK, store credit 500 SEK.
guide-3-highlight: 5 000 SEK
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Error_Handling_Cheat_Sheet.html
source: shop/src/variants/transfer-without-rollback
summary-vulnerability: Moving store credit to a gift card is two writes with no transaction: the card is credited, then the credit debited, and an error between them undoes nothing.
summary-exploit: Anna moves 5 000 SEK from 500 SEK of store credit: the debit fails the database's check, the error page shows, and her gift card keeps 5 000 SEK.
summary-fix: Fixed runs both writes in one transaction and rolls back on any error, so a failed transfer moves nothing.
---

## What

Nordvik's shop gives store credit for returns, and a customer can move it onto her gift card: the **Store credit** page
shows both balances and a form, **Move to your gift card**, with an amount and a message for whoever gets the card.
Anna Berg has 500 SEK of store credit and a gift card, `GC-3012-4471`, at 0 SEK.

A move is two writes: the gift card is credited, then the store credit is debited. The database itself refuses store
credit below zero (a `CHECK` constraint), so a move of more than Anna has fails on the debit. The question is what is
left behind when it does: the card's credit has already happened.

This is **improper cleanup on a thrown exception** (OWASP Top 10:2025 A10, Mishandling of Exceptional Conditions): the
error is caught or reported, but the work done before it isn't undone, and the system is left half way. Each mode has
its own balances. After a run they've changed: Reset before presenting this again.

## Demo

**1. Vulnerable.** Anna signs in:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

**Store credit**: 500 SEK, and gift card GC-3012-4471 at 0 SEK. She moves ten times what she has:

```victim
5000
```

"Something went wrong. Please try again." And the balances under it: store credit **500 SEK**, gift card **5 000 SEK**.
The trace shows the two writes: the card's `UPDATE nordvik_2025.giftcards SET balance = balance + ? …` → `ok`, then
the store credit's `UPDATE nordvik_2025.store_credit SET balance = balance - ? …` → `ER_CHECK_CONSTRAINT_VIOLATED`. The
shop said the move failed, and half of it stayed: 5 000 SEK on a gift card, out of nothing.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The team noticed the cards and added an undo: when the debit fails
because there isn't enough credit, take the credit back off the card. Sign in again:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The same amount:

```victim
5000
```

"You don't have enough store credit." and the card at 0 SEK: the trace shows the undo,
`UPDATE nordvik_2025.giftcards SET balance = balance - ? …` → `ok`. Now Anna moves what she has, 500 SEK:

```victim
500
```

with a birthday message for the card:

```victim
Happy birthday Maja, from all of us at the office!
```

"Something went wrong. Please try again." The store credit is still **500 SEK**, and the gift card has **500 SEK**. The
message is longer than the 40 characters its column holds, so the debit failed with `ER_DATA_TOO_LONG`, an error the
undo doesn't know about. Anna can do it again and again: 500 SEK more each time, and the store credit never moves.

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

```victim
5000
```

"The transfer didn't go through. Nothing was moved." The trace: `START TRANSACTION`, the card's credit, the failed
debit, `ROLLBACK`. Now the 500 SEK with the message:

```victim
500
```

```victim
Happy birthday Maja, from all of us at the office!
```

The same answer, and the balances are as they were: store credit 500 SEK, gift card 0 SEK. A move of 200 SEK with a
short message moves 200 SEK in every mode.

## Why

The store credit's table refuses a balance below zero, and its message column holds 40 characters:

```sql
memo VARCHAR(40) NOT NULL DEFAULT '',
CONSTRAINT store_credit_not_negative CHECK (balance >= 0)
```

Both rules are right, and both make the debit throw. The vulnerable move is two separate writes on the shop's pool:

```ts
await store.creditCard(amount);
await store.debitCredit(amount, memo);
```

- The first write is committed the moment it runs: MySQL's autocommit makes each statement its own transaction.
- When the second throws, the error goes up to the page, which says something went wrong. Nothing undoes the first.
  The order of the writes decides who loses: card first, then debit, so the shop pays.

The naive fix undoes the credit, but only for the error it had seen:

```ts
} catch (err) {
  if ((err as { code?: unknown }).code === CHECK_VIOLATED) {
    await store.undoCardCredit(amount);
    throw new TransferRefused("not-enough");
  }
  throw err;
}
```

- A compensating write written per error is a list, and the second write can fail in more ways than the list has: a
  message too long, a lost connection, a deadlock, a timeout.
- The undo is a third write of its own, and it can fail too, leaving the card credited all the same.

## Fix

`fixed.ts` makes the two writes one unit of work: a transaction on one connection, rolled back on any error:

```ts
const tx = await store.session();
try {
  await tx.begin();
  await tx.creditCard(amount);
  await tx.debitCredit(amount, memo);
  await tx.commit();
} catch (err) {
  await tx.rollback();
  const code = (err as { code?: unknown } | null)?.code ?? "error";
  console.error(`credit: transfer rolled back (${String(code)})`);
  throw new TransferRefused("nothing-moved");
} finally {
  tx.release();
}
```

- **The database does the cleanup.** Until `commit()`, neither write is visible to anyone else, and `rollback()`
  takes back whatever happened, whichever statement failed and why. The code doesn't need to know the errors.
- **Any error is a failed transfer.** The customer is told nothing was moved, which is now true, and the server's log
  gets the error's code.
- `finally` gives the connection back to the pool on every path, the error path included.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Work that must happen together (a debit and a credit, an order and its payment) belongs in one transaction, rolled
  back on any error.
- Don't write an undo per error: the list is never complete. Let the transaction undo everything, whatever failed.
- An error page is not cleanup. "Something went wrong" while half the work stays done is the bug.
- Think about the order of writes: the one that pays out should come last, or not happen at all without the other.
- Weakness: [CWE-460: Improper Cleanup on Thrown Exception](https://cwe.mitre.org/data/definitions/460.html).
- Further reading: the [OWASP Error Handling Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Error_Handling_Cheat_Sheet.html).
