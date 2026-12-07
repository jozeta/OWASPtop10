---
id: negative-quantity
category: A04
vulnerability: Price integrity
title: A basket that takes a negative quantity
target: shop
entry: login
modes: vulnerable, naive, fixed
order: 20
cwe: CWE-1284
severity: 4
severity_reason: Any customer makes one line of an order pay for another, down to a refund
copy: 3
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-3-field: qty-pot
guide-3-submit: default
guide-4-field: customer
guide-5-field: secret
guide-5-submit: default
guide-6-field: qty-pot
guide-6-submit: default
guide-7-field: qty-pot
guide-7-submit: default
guide-8-field: customer
guide-9-field: secret
guide-9-submit: default
guide-10-field: qty-pot
guide-10-submit: default
guide-1-why: Anna Berg is an ordinary customer of the shop. She signs in in her own browser.
guide-2-why: Her password. The shop opens her basket: the wool blanket at 1 290 SEK and the enamel coffee pot at 379 SEK, one of each.
guide-3-why: The coffee pot's quantity is a text field, and the shop takes any whole number. Minus four pots are worth −1 516 SEK, more than the blanket costs.
guide-4-why: The team's fix: an order whose total is below zero is refused. Sign in again in this mode.
guide-5-why: The same password. Each mode has its own sessions.
guide-6-why: The same −4: "The order total can't be negative." The fix checks the sum, not the quantity that made it.
guide-7-why: −3 pots take 1 137 SEK off the blanket and leave a total of 153 SEK, above zero. The order is placed: the blanket for 153 SEK.
guide-8-why: Fixed checks each quantity. Sign in once more.
guide-9-why: And the password.
guide-10-why: The same −3: "Quantities are 0 to 10." A quantity is a count of things, and the shop now says what a count may be.
summary-vulnerability: `checkQuantities` accepts any whole number, so a quantity of -4 is a line worth -1 516 SEK that pays for the other lines.
summary-exploit: Anna types -4 for the coffee pot: the order's total is -226 SEK and the shop refunds her card.
summary-fix: Every quantity is checked against what a customer can order, 0 to 10, instead of only checking the sum.
guide-3-highlight: −226 SEK
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html
source: shop/src/variants/negative-quantity
---

## What

Nordvik's basket lists what the customer has chosen, each item with a quantity field, the sums, the total and a
**Place order** button. The shop prices each line from its own catalogue, so the client-trusted price from the last
lesson is gone. But the quantity is still the customer's to type, and the shop takes any whole number:

```text
Wool blanket, fjord blue    1 290 SEK   ×  1   =   1 290 SEK
Enamel coffee pot             379 SEK   × −4   =  −1 516 SEK
                                          Total     −226 SEK
```

Nobody designed a negative coffee pot. The multiplication works anyway, and one line of the order pays for the
other: the blanket costs nothing, and the card is refunded the rest. This is an **insecure design**: the rules for
what a quantity may be were never written down, so the code allows whatever arithmetic allows.

The attacker is Anna Berg, an ordinary customer. The Victim pane is her own browser, and every step is a number typed
into the shop's own page.

## Demo

**1. Vulnerable.** Anna signs in:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The shop opens her basket: **Wool blanket, fjord blue** and **Enamel coffee pot**, one of each, 1 669 SEK. She types
a quantity of her own for the coffee pot and places the order:

```victim
-4
```

The order's page: the blanket 1 × 1 290 SEK, the coffee pot −4 × 379 SEK = **−1 516 SEK**, "Total **−226 SEK**" and
"We refund 226 SEK to your card." The trace shows `basket: posted qty-blanket=1, qty-pot=-4; order #… charged −226 SEK`.

**2. Naive fix.** Switch to *Naive fix* (press `2`). After the refunds showed up in the books, the team refused any
order whose total is below zero. Sign in again:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The same quantity:

```victim
-4
```

"The order total can't be negative." Anna takes one pot less off:

```victim
-3
```

The order is placed: the blanket 1 290 SEK, the coffee pot −3 × 379 SEK = −1 137 SEK, "Total **153 SEK**". The blanket
for 153 SEK, and the check was happy because the sum was positive.

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

```victim
-3
```

"Quantities are 0 to 10." and no order. Two blankets and one coffee pot order as before (2 959 SEK), and a quantity
of 0 takes an item out of the order.

## Why

The basket's plumbing reads each quantity as a whole number (`/^-?\d{1,3}$/`, the same in every mode), else "Enter a
whole number." That is a check of the *format*: the text is a number. `vulnerable.ts` then asks nothing about its
meaning:

```ts
export const checkQuantities: CheckQuantities = () => {
  return null;
};
```

- `-4` is a whole number, so it becomes a line, and `qty * unitPrice` is −1 516 SEK. The total is a sum, and a sum
  happily goes below zero.
- Each piece is correct on its own: the prices are the catalogue's, the arithmetic is right. The flaw is that no one
  decided what a quantity is allowed to be.

The naive fix checks the result:

```ts
if (totalOf(lines) < 0) return "The order total can't be negative.";
```

- It treats the symptom the books showed, a refund, and not its cause. A negative line that leaves the total above
  zero still pays for the other lines: −3 pots take 1 137 SEK off the blanket.
- Every rule written as "the total must be at least X" has the same hole: the attacker tunes the bad value until the
  total passes.

## Fix

`fixed.ts` checks every quantity against what a customer can actually order:

```ts
if (!lines.every((l) => l.qty >= 0 && l.qty <= 10)) return "Quantities are 0 to 10.";
```

- **Validate each value against its business meaning, not just its type.** A quantity is a count of things: zero
  or more, and at most what the shop sells to one customer. The range is a business rule, written down and enforced
  on the server.
- **Check the inputs, not only the result.** A check on the total cannot tell an honest order from a negative line
  hidden in a positive sum.
- A browser-side check (a script, or `min="0"` on a number field) helps honest customers; it stops nobody, since the
  request is the customer's.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Format is not meaning: "a whole number" is a type check; "0 to 10 of this item" is the rule. Write down the range
  of every number with money behind it (quantities, amounts, percentages, points) and enforce it on the server.
- Check each input, not only the total. A sum that looks fine can hide a line that should never exist.
- Ask what the designer never pictured: negative, zero, huge, fractional, repeated.
- Weakness: [CWE-1284: Improper Validation of Specified Quantity in Input](https://cwe.mitre.org/data/definitions/1284.html).
- Further reading: the [OWASP Input Validation Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html).
