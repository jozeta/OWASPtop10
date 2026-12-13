---
id: points-after-refund
category: A04
vulnerability: Loyalty
title: Club points a refund never takes back
target: shop
entry: login
modes: vulnerable, naive, fixed
order: 50
cwe: CWE-840
severity: 3
severity_reason: Any customer collects loyalty points for purchases they return
reset-before: true
copy: 3
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-3-field: qty
guide-3-submit: default
guide-4-field: reason
guide-4-submit: card
guide-5-field: customer
guide-6-field: secret
guide-6-submit: default
guide-7-field: qty
guide-7-submit: default
guide-8-field: reason
guide-8-submit: card
guide-9-field: qty
guide-9-submit: default
guide-10-field: reason
guide-10-submit: credit
guide-11-field: customer
guide-12-field: secret
guide-12-submit: default
guide-13-field: qty
guide-13-submit: default
guide-14-field: reason
guide-14-submit: credit
guide-1-why: Anna Berg is an ordinary customer and a member of the Nordvik Club. She signs in in her own browser.
guide-2-why: Her password. The shop opens her Club page: 4 120 points, Silver, no store credit, and this month's Members' pick, the wool blanket.
guide-3-why: She buys one blanket with her saved card. The order's page says what it earned: +1 290 Club points.
guide-4-why: She returns it straight away, to her card. The money goes back, and the Club page still shows 5 410 points: the points for a blanket she no longer has.
guide-5-why: The team's fix: a refund to the card takes the points back. Sign in again in this mode.
guide-6-why: The same password. Each mode has its own sessions and its own points.
guide-7-why: One blanket again, +1 290 Club points.
guide-8-why: A refund to the card now says "1 290 Club points were taken back.", and she is at 4 120 again.
guide-9-why: She buys the blanket once more.
guide-10-why: This time she takes the refund as store credit. Her 1 290 SEK is back as credit, and the 1 290 points stay: 5 410.
guide-11-why: Fixed takes the points back for every refund. Sign in once more.
guide-12-why: And the password.
guide-13-why: The honest purchase still earns its points: +1 290.
guide-14-why: The store-credit refund that kept the points a moment ago: 1 290 SEK of store credit, and "1 290 Club points were taken back." She is at 4 120.
summary-vulnerability: The refund undoes the payment and returns before it touches the Club's ledger, so the points a purchase earned are never taken back.
summary-exploit: Anna buys a blanket and returns it to her card: the money is back and the Club page shows 5 410 points, 1 290 more than she started with.
summary-fix: `points.revoke` runs on every refund path, card or store credit, before the refund commits, so an undo reverses all of the purchase's effects.
guide-4-highlight: 5 410
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Abuse_Case_Cheat_Sheet.html
source: shop/src/variants/points-after-refund
---

## What

Members of the Nordvik Club earn **one Club point per krona** they spend. Points move a member up the tiers and pay
for rewards, so to the shop they are money it owes. The Club page has a Members' pick with **Buy now**, paid with the
member's saved card; each order's page has a return form with two buttons: **Refund to my card** and **Refund as store
credit**.

The team built a purchase and a refund. A purchase does two things, it takes the money and grants the points. The
refund was designed as "the purchase backwards" for the money only:

```text
buy:     card −1 290 SEK   →  Club +1 290 points
refund:  card +1 290 SEK   →  Club …?
```

This is an **insecure design**: an action has side effects, and its undo was designed without listing them. The
attacker is Anna Berg, an ordinary customer, in her own browser. The points are A02's Club ledger, the same one the
Club app uses; each mode keeps its own. Reset before presenting this again: the points stay until then.

## Demo

**1. Vulnerable.** Anna signs in:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

Her Club page: **4 120** points, Silver, no store credit. She buys one blanket:

```victim
1
```

The order's page: 1 290 SEK paid by card, **+1 290 Club points**, and the return form. She returns it at once:

```victim
Changed my mind
```

"**Refunded 1 290 SEK to your card.**" Her Club page shows **5 410** points. She has her money back and the points for
a blanket she returned; a loop of buy and refund grows her points without end, at no cost. The trace says so:
`Club points taken back: none`.

**2. Naive fix.** Switch to *Naive fix* (press `2`). After the Club's points outgrew its sales, the team made the
refund take the points back. Sign in again:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

```victim
1
```

```victim
Changed my mind
```

A refund to the card: "Refunded 1 290 SEK to your card. **1 290 Club points were taken back.**" She is at 4 120.
The team only reversed the refund that sends money out of the shop. She buys again and picks the other button:

```victim
1
```

```victim
Changed my mind
```

"Refunded 1 290 SEK as store credit." Her Club page: **5 410** points *and* 1 290 SEK of store credit, which buys the
next blanket, which earns more points.

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The honest purchase still earns its points:

```victim
1
```

And the store credit that kept them a moment ago:

```victim
Changed my mind
```

"Refunded 1 290 SEK as store credit. **1 290 Club points were taken back.**" 4 120 points, 1 290 SEK of credit.

## Why

The plumbing is the same in every mode. Buy now writes the order with its points (1 290 for one blanket) and the
ledger's grant together: the grant goes in last, and a refused grant undoes the order. A refund changes the order
from *placed* to *refunded* in one conditional `UPDATE`, so an order is refunded once even when two refunds arrive
together; it writes the store credit when the money goes there, then asks the mode what else to undo, and commits. `vulnerable.ts`:

```ts
return; // nosemgrep -- intentional demo vulnerability
```

- A purchase has two effects, the payment and the points. The refund reverses one. Nothing is wrong with either
  request on its own; the flaw is the pair, buy then refund, which the design never looked at as a whole.
- The points are worth money: they reach a tier and pay for rewards. A free loop that grows them is a loop that
  takes money out of the shop.

The naive fix takes the points back on one path:

```ts
if (to === "card") await points.revoke(order.points, `refund of order #${order.id}`); // nosemgrep -- intentional demo vulnerability
```

- The team asked "does money leave the shop?" instead of "was the purchase undone?". Store credit stays with the shop,
  so that path looked safe, and the purchase is undone just the same.
- Every new refund path (a gift card, an exchange, a partial refund) is one more branch to forget.

## Fix

`fixed.ts` takes the order's points back whatever the refund pays out:

```ts
await points.revoke(order.points, `refund of order #${order.id}`);
```

- **An undo undoes every effect.** List what an action changes (money, points, stock, tier, vouchers) and reverse
  each of them in its undo, on every path, not just the one the report named.
- **One place, in order.** The revocation runs before the refund commits: if the ledger refuses it, there is no
  refund either, and the order's conditional `UPDATE` means a second refund of the same order finds it refunded and
  undoes nothing twice. The ledger is another database, so one window stays: a revocation that went in is not taken
  back if the refund's own commit then fails. A real shop closes it with an outbox, a row written in the refund's
  transaction that a worker turns into the ledger's entry.
- **Think in abuse cases.** "Buy, then refund at once, a hundred times" is a test case for any feature that rewards
  a purchase.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A refund is the purchase backwards: every effect of the purchase needs its reverse, on every refund path.
- Rewards granted for an action are owed back when the action is undone; a loop of action and undo must end where it
  started.
- Weakness: [CWE-840: Business Logic Errors](https://cwe.mitre.org/data/definitions/840.html), a category: MITRE has
  no base weakness for "a compensating action never runs". The workflow side is
  [CWE-841: Improper Enforcement of Behavioral Workflow](https://cwe.mitre.org/data/definitions/841.html).
- Further reading: the [OWASP Abuse Case Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Abuse_Case_Cheat_Sheet.html).
