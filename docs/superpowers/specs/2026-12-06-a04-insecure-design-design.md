# A04 Insecure Design: design

Amends the main design ([2026-11-27-owasptop10-design.md](2026-11-27-owasptop10-design.md), A04 catalogue) with the
demo review's A04 paragraph (`.superpowers/demo-review/planned.md`), the backlog's A04 planning note (R10: no overlap
with A07's reset token and code limits, or A02's share link and password storage) and the owner's standing direction
of 2026-12-06 ("continue with all steps", go with the recommendations).

## Intent

A04 shows developers flaws that no input filter fixes: the business rule itself is missing or trusts the wrong party.
Every lesson is a Nordvik feature that works for honest users and breaks when someone uses it in an order or amount
the designer never pictured. The landing is always the app's own page showing money, points or an account that should
not have moved, simple to follow and visible to the room.

## Lessons (proposed lineup)

Every lesson has Vulnerable, Naive and Fixed modes and the usual five steps; Naive is a plausible half-measure.

| # | id (working) | system | the design flaw | lands on |
|---|---|---|---|---|
| 1 | `client-trusted-price` | shop | the cart posts each line's price, and the server charges it | the order confirmation and Orders page show the jacket for 1 kr (Victim) |
| 2 | `negative-quantity` | shop | the cart accepts a negative quantity, so one line pays for another | an order whose total is near zero, its lines on the confirmation (Victim) |
| 3 | `coupon-stacking` | shop | a single-use coupon is checked per request, not per order or customer | the same code applied again and again, the total falling on the checkout page (Victim) |
| 4 | `checkout-step-skip` | shop | the confirm step trusts that payment happened because the flow normally gets there through it | an order marked placed with no payment on Orders (Victim) |
| 5 | `gift-card-race` | shop | the balance is checked, then a slow payment-provider call, then debited, with no lock | one 500 kr gift card spent twice; both orders on Orders, the card's history (terminal `curl --parallel`, then Victim) |
| 6 | `points-after-refund` | shop (Nordvik Club, A02's ledger) | points are granted at purchase and never taken back on refund | the Club page keeps the points after the refund (Victim) |
| 7 | `reset-host-poisoning` | portal | the reset mail's link is built from the request's `X-Forwarded-Host` | Erik's reset mail links to the collector; his token lands on `loot/oob`, then the attacker sets his password (Victim) |

"Unlimited OTP attempts by design" from the catalogue is dropped: it duplicates A07's `mfa-code-brute-force`
(demo review). Teaching order is the builder's call (simplest first). If a lesson proves flaky or too heavy in its
spike, it drops to the backlog rather than being faked.

## Decisions

- **No fake demos, real landings**, as in A01–A08: the result is the shop's or portal's own page (order confirmation,
  Orders, Club, Fjordpost Mail, the collector's Callbacks page), never a lab status line.
- **The race is deterministic (demo review).** Vulnerable has a realistic wait between the balance check and the debit
  (a payment-provider call of a few hundred milliseconds), and one `attacker-terminal` fence fires both requests with
  `curl --parallel`, so the double spend shows every time. Naive narrows the window (for example re-reads the balance
  before debiting) but still has one; Fixed debits atomically (a conditional `UPDATE … WHERE balance >= ?` or a row
  lock). A stack test runs the fence many times on Vulnerable and Fixed.
- **Host-header poisoning goes around the gateway (demo review).** The gateway refuses any `Host` but
  `127.0.0.1:<port>`, so the attack goes from the attacker box to the portal's `nordvik` address
  (`10.68.0.12:3000`) with `X-Forwarded-Host` (the realistic header behind a proxy). Erik's reset mail in Fjordpost
  Mail then links to the collector. Naive is a plausible half-measure (for example trusting `X-Forwarded-Host` only
  when it ends with an allowed suffix, which `nordvik.example.attacker` style names pass, or allowing it only from
  "internal" sources that include the attacker's network). Fixed builds the link from configuration only. This
  lesson must not repeat A07's reset-token lessons (R10): the token is strong; the flaw is where the link points.
- **Points after refund reuses A02's Club ledger** (`club-ledger.ts`), per mode, so no new store is needed.
- **No new services expected.** Everything lives in the shop and the portal (and Fjordpost Mail, the collector and
  the victim bot as they are). If a lesson needs a new victim-bot action (Erik opening his reset mail and following
  the link), it is added to `packages/trace/src/victim.ts` like A07's.
- **Per-mode state** as in A02 and A05: rows carry `scope = '<variant>/<mode>'`, cookies sit on the mode's path,
  Reset restores the seed.
- **If a safety check refuses a lesson's content while building, that lesson pauses** (backlog entry); nothing is
  reworded to get past it, and the other lessons proceed.

## Constraints (unchanged)

Containment is a hard invariant; the presenter is not vulnerable; VULNERABLE ON PURPOSE + nosemgrep; stack tests
prove the attack on Vulnerable, the bypass on Naive, both failing on Fixed; Demo budget R1; targets light only; no
version bump (the owner numbers releases).

## Left to the builder (the plan)

Pages and routes per lesson, each Naive bypass, the race's timing and fence, the reset-poisoning Naive rule and the
victim-bot step, the seeded products, coupons and gift cards, teaching order, and the stack and browser rows.
