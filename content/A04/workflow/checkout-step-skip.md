---
id: checkout-step-skip
category: A04
vulnerability: Workflow
title: A confirm page that trusts the payment happened
target: shop
entry: login
modes: vulnerable, naive, fixed
order: 40
cwe: CWE-841
severity: 4
severity_reason: Any customer places paid orders without paying
copy: 14
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-5-field: customer
guide-6-field: secret
guide-6-submit: default
guide-10-field: customer
guide-11-field: secret
guide-11-submit: default
guide-14-field: cardnumber
guide-14-submit: default
guide-1-why: Anna Berg is an ordinary customer of the shop. She signs in in her own browser.
guide-2-why: Her password. The shop opens her basket: one wool blanket, 1 290 SEK, and "Go to payment".
guide-3-why: Fjordpay's payment page for her basket. Opening it creates her order, awaiting payment, and asks for a card: "Pay 1 290 SEK".
guide-4-why: Anna doesn't pay. She opens the shop's confirm page herself, the address Fjordpay would send her back to. The shop places the order.
guide-5-why: The team's fix: the confirm page checks Fjordpay's return flag. Sign in again in this mode.
guide-6-why: The same password. Each mode has its own sessions.
guide-7-why: Fjordpay's page again, with a new order awaiting payment in this mode.
guide-8-why: The confirm page without paying is refused now: "Your payment was not completed." The order stays unpaid.
guide-9-why: Fjordpay returns a paying customer with ?status=paid in the address. Anna types it herself, and the order is placed.
guide-10-why: Fixed asks the shop's own record of what Fjordpay captured. Sign in once more.
guide-11-why: And the password.
guide-12-why: Fjordpay's page, with this mode's order awaiting payment.
guide-13-why: The flag that worked a moment ago: "We haven't received your payment yet." The shop has no captured payment for this order.
guide-14-why: The honest customer pays with a test card. Fjordpay captures 1 290 SEK, sends her back, and the order is placed.
summary-vulnerability: The confirm page places the order without asking whether Fjordpay captured a payment: reaching the page is treated as proof of payment.
summary-exploit: Anna opens `checkout/confirm` without paying and gets Order is placed, Paid by card, with no payment on record.
summary-fix: The order is placed only when the payment record exists, so the flag in the address means nothing.
guide-4-highlight: is placed.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Transaction_Authorization_Cheat_Sheet.html
source: shop/src/variants/checkout-step-skip
---

## What

Nordvik's checkout has three steps. The basket's **Go to payment** opens Fjordpay's payment page, which creates the
order, *awaiting payment*. When the card is charged, Fjordpay sends the customer back to the shop's confirm page,
`checkout/confirm`, and that page places the order:

```text
basket  →  checkout/pay (Fjordpay)  →  checkout/confirm  →  "Thank you! Order #… is placed."
```

Every test the team ran went through those steps in that order, so the confirm page never asks whether a payment
happened: in the flow it was built for, it always had. But a step is only a URL, and a customer can open any URL in
any order.

This is an **insecure design**: the workflow lives in the designer's head and in the links between the pages, and
nowhere in the server's state. The attacker is Anna Berg, an ordinary customer, in her own browser; every step is a
page of the shop or an address she types.

## Demo

**1. Vulnerable.** Anna signs in:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The shop opens her basket: **Wool blanket, fjord blue**, 1 290 SEK. She goes to payment:

```victim-link
checkout/pay
```

Fjordpay's page: her order, awaiting payment, and a card field with **Pay 1 290 SEK**. She doesn't pay. She opens
the page Fjordpay would send her back to:

```victim-link
checkout/confirm
```

"Thank you! **Order #… is placed.**" Her Orders page lists it as *Placed · Paid by card*, and the shop has no payment
for it. The trace says so: `confirm: order #…, no status, payment record: none; placed`.

**2. Naive fix.** Switch to *Naive fix* (press `2`). After the books showed orders nobody had paid for, the team
had the confirm page check the flag Fjordpay adds to its return address. Sign in again:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

```victim-link
checkout/pay
```

The confirm page without paying:

```victim-link
checkout/confirm
```

"Your payment was not completed." Fjordpay returns a paying customer to `checkout/confirm?status=paid`, so Anna
types that:

```victim-link
checkout/confirm?status=paid
```

"Thank you! **Order #… is placed.**" The flag is in the address, and the address is hers.

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

```victim-link
checkout/pay
```

The flag that worked a moment ago:

```victim-link
checkout/confirm?status=paid
```

"We haven't received your payment yet." The honest customer pays with a test card:

```victim
4111 1111 1111 1111
```

Fjordpay captures 1 290 SEK and sends her back to the confirm page: "Thank you! **Order #… is placed.**"

## Why

The checkout's plumbing is the same in every mode. `checkout/pay` creates the pending order; paying records a
captured payment for it in the shop's own `a04_payments`; `checkout/confirm` takes the customer's newest pending
order and asks the mode whether it may place it. `vulnerable.ts`:

```ts
return true; // nosemgrep -- intentional demo vulnerability
```

- The confirm step assumes the step before it ran. Nothing on the server ties "placed" to "paid": the only thing
  between them is the link Fjordpay follows, and a customer can follow it without Fjordpay.
- Nothing is wrong with the payment page. The flaw is that a later step trusts the order of the steps instead of
  checking the state the earlier step was supposed to leave.

The naive fix reads the flag in Fjordpay's return address:

```ts
return req.query["status"] === "paid"; // nosemgrep -- intentional demo vulnerability
```

- `?status=paid` is part of a URL the browser opens. Whoever opens the URL writes the flag. The fix moved the trust
  from "the customer came from Fjordpay" to "the customer says they came from Fjordpay", which is the same thing.

## Fix

`fixed.ts` places the order only when the shop's own record says this order was paid in full:

```ts
return payments.captured(order.id, order.charged);
```

- **Check the state, not the path.** The confirm step asks the question that matters, "was this order paid?", of a
  record only the payment step writes, for this order and for its amount. The order of the requests no longer
  matters.
- **The provider's word comes from the provider.** In a real shop the captured payment comes from Fjordpay's
  server, as a signed webhook or a server-to-server status call (the A08 webhook lesson), never from a parameter in
  the customer's browser.
- **Every step checks its own preconditions.** A multi-step workflow is a state machine on the server: each step
  checks that the state allows it and moves the state on, so a skipped or repeated step finds the wrong state.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A workflow is not enforced by the links between its pages. Any step is a URL a customer can open first, twice or
  never.
- A flag in a redirect URL is the customer's input. Decide "paid" from a record the customer cannot write.
- Model the workflow as server-side state, and have every step check it.
- Weakness: [CWE-841: Improper Enforcement of Behavioral Workflow](https://cwe.mitre.org/data/definitions/841.html).
- Further reading: the [OWASP Transaction Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Transaction_Authorization_Cheat_Sheet.html).
