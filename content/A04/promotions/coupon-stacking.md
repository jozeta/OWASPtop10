---
id: coupon-stacking
category: A04
vulnerability: Promotions
title: A single-use coupon applied again and again
target: shop
entry: login
modes: vulnerable, naive, fixed
order: 30
cwe: CWE-837
severity: 4
severity_reason: Any customer cuts an order to almost nothing with one single-use coupon
reset-before: true
copy: 3
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-3-field: coupon
guide-3-submit: apply
guide-4-field: coupon
guide-4-submit: apply
guide-5-field: coupon
guide-5-submit: apply
guide-6-field: coupon
guide-6-submit: apply
guide-7-field: customer
guide-8-field: secret
guide-8-submit: default
guide-9-field: coupon
guide-9-submit: apply
guide-10-field: coupon
guide-10-submit: apply
guide-11-field: coupon
guide-11-submit: apply
guide-12-field: coupon
guide-12-submit: apply
guide-13-field: coupon
guide-13-submit: apply
guide-14-field: customer
guide-15-field: secret
guide-15-submit: default
guide-16-field: coupon
guide-16-submit: apply
guide-17-field: coupon
guide-17-submit: apply
guide-1-why: Anna Berg is an ordinary customer of the shop. She signs in in her own browser.
guide-2-why: Her password. The shop opens her basket: one wool blanket, 1 290 SEK, and a field for a coupon code.
guide-3-why: WELCOME-300 is the newsletter's welcome coupon, 300 SEK off, once per order. Applied once, the total is 990 SEK.
guide-4-why: The same code again. The shop never asks whether this coupon is already in the basket: another 300 SEK off.
guide-5-why: A third time. Every request is a new application of the same coupon.
guide-6-why: A fourth time: four lines of WELCOME-300, and the blanket costs 90 SEK.
guide-7-why: The team's fix: a code that is already in the basket is refused. Sign in again in this mode.
guide-8-why: The same password. Each mode has its own sessions.
guide-9-why: The first WELCOME-300 is applied as before: 990 SEK.
guide-10-why: The same code again is refused: "WELCOME-300 is already applied." The fix compares the code as it was typed.
guide-11-why: The lookup ignores case, so welcome-300 finds the same coupon. As typed, it is a new spelling, so it is applied again.
guide-12-why: Welcome-300 is a third spelling of the same coupon: 300 SEK more off.
guide-13-why: wELCOME-300 is a fourth: the blanket costs 90 SEK again, with the fix in place.
guide-14-why: Fixed applies each coupon under its own id. Sign in once more.
guide-15-why: And the password.
guide-16-why: One WELCOME-300 is still applied, and the honest customer still gets 300 SEK off: 990 SEK.
guide-17-why: welcome-300 is the same coupon, whatever the spelling: "This coupon is already applied." The total stays 990 SEK.
summary-vulnerability: The basket keys each coupon application by something other than the coupon, so the database's uniqueness check never fires.
summary-exploit: Anna applies `WELCOME-300` four times: four coupon lines, and the blanket costs 90 SEK instead of 1 290.
summary-fix: Each coupon is stored under its own id whatever the spelling, so the second application is refused.
guide-6-highlight: 90 SEK
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Abuse_Case_Cheat_Sheet.html
source: shop/src/variants/coupon-stacking
---

## What

Nordvik's newsletter sends every new subscriber a welcome coupon: **WELCOME-300**, 300 SEK off, once per order. The
basket has a field for it: type the code, press **Apply**, and the coupon shows up as a line under the items, with the
new total. Nobody wrote down what "once" means on the server. The basket stores each application of a coupon under a
key, and the database refuses a key it already has; whether that key names the *coupon* or something else is the
code's decision:

```text
Wool blanket, fjord blue          1 290 SEK
Coupon WELCOME-300                 −300 SEK
Coupon WELCOME-300                 −300 SEK
Coupon WELCOME-300                 −300 SEK
Coupon WELCOME-300                 −300 SEK
                         Total        90 SEK
```

This is an **insecure design**: the rule "one coupon, one use" exists in the marketing text, and nowhere in the
code. The attacker is Anna Berg, an ordinary customer, in her own browser; every step is a code typed into the
shop's own basket. The coupons stay in her basket until she orders, so Reset before presenting this again.

## Demo

**1. Vulnerable.** Anna signs in:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The shop opens her basket: **Wool blanket, fjord blue**, 1 290 SEK. She applies the welcome coupon:

```victim
WELCOME-300
```

"Coupon WELCOME-300 −300 SEK", and the total is 990 SEK. She applies it again:

```victim
WELCOME-300
```

And again:

```victim
WELCOME-300
```

And a fourth time:

```victim
WELCOME-300
```

Four lines of **Coupon WELCOME-300**, and "Total **90 SEK**". The trace shows each one, ending with
`coupon: typed WELCOME-300; applied WELCOME-300, 4 in the basket, total 90 SEK`.

**2. Naive fix.** Switch to *Naive fix* (press `2`). After the welcome coupons cost more than the newsletter brought
in, the team made a code that is already in the basket count once. Sign in again:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

```victim
WELCOME-300
```

Applied: 990 SEK. The same code again:

```victim
WELCOME-300
```

"WELCOME-300 is already applied." Anna types it in lower case:

```victim
welcome-300
```

Applied: 690 SEK. The shop found the coupon, and the basket saw a code it didn't have yet. Two more spellings:

```victim
Welcome-300
```

```victim
wELCOME-300
```

Four lines of **Coupon WELCOME-300** again, and "Total **90 SEK**".

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The honest customer's coupon still works:

```victim
WELCOME-300
```

Applied: 990 SEK. Any spelling of it again:

```victim
welcome-300
```

"This coupon is already applied." The total stays 990 SEK.

## Why

The basket's plumbing is the same in every mode. It looks the typed code up (`WHERE code = ?`, and the column's
default collation, `utf8mb4_0900_ai_ci`, ignores case), then stores the application with
`INSERT INTO a04_basket_coupons (…, apply_key)`, where the primary key makes each `apply_key` unique in the basket.
The mode decides the key. `vulnerable.ts`:

```ts
return randomUUID();
```

- Every request gets a key no other request has, so the unique key never refuses anything. "Once" is checked per
  request, and a request is exactly what the attacker repeats.
- Nothing is wrong with the lookup, the insert or the total. The flaw is that nobody decided what one *use* of a
  coupon is.

The naive fix keys the application on the code as typed:

```ts
return typed;
```

- `apply_key` is `VARBINARY`, compared byte for byte, so `WELCOME-300` and `welcome-300` are two keys. The lookup
  ignores case, so both find coupon 1. Two parts of one feature disagree about what "the same code" is.
- The fix closed the exact replay the bug report showed (the same text twice), and not the class: any second
  spelling the lookup accepts is a new application. An accent-insensitive collation adds more (`wélcome-300`).

## Fix

`fixed.ts` applies a coupon under the coupon's own identity:

```ts
return `coupon:${coupon.id}`;
```

- **Identify the thing, not its spelling.** The lookup turns whatever was typed into a coupon; from then on, the
  coupon's id is what "already applied" means. However the code was typed, the key is the same.
- **Let the database enforce the rule.** The basket's primary key refuses the second `coupon:1` even when two
  requests arrive together; a check-then-insert in code ("is it in the basket yet?") would have a race of its own.
- **Write the business rule down.** This shop's rule is once per order: the key holds a coupon once in a basket, and
  placing the order clears the basket. "Once per customer" or "500 redemptions in total" would each be a key or a
  counter of their own (the customer and the coupon, or a stock to take from), enforced on the server, not a sentence
  in the newsletter.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A single-use rule needs a definition of "use" and a server that enforces it. "Once per request" is no rule at
  all: the attacker sends as many requests as they like.
- When one part of a feature normalizes input (a case-insensitive lookup) and another compares it raw, the attacker
  lives in the gap. Compare identities after the lookup, not the text before it.
- A unique key in the database enforces "once" even under concurrency; a check in code does not.
- Weakness: [CWE-837: Improper Enforcement of a Single, Unique Action](https://cwe.mitre.org/data/definitions/837.html).
- Further reading: the [OWASP Abuse Case Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Abuse_Case_Cheat_Sheet.html).
