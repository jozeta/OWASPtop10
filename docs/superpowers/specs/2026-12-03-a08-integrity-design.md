# A08 Software and Data Integrity Failures: design

Amends the main design ([2026-11-27-owasptop10-design.md](2026-11-27-owasptop10-design.md), A08 catalogue) with the
demo review's A08 paragraph (`.superpowers/demo-review/planned.md`) and the owner's standing direction of
2026-12-03 ("continue with the plan", go with the recommendations).

## Intent

A08 shows developers that data and code they did not check are trusted anyway: a cookie the server never signed,
a webhook nobody authenticated, a script fetched without a hash, a package resolved from the wrong registry, an
update downloaded over plain HTTP. Each lesson is a Nordvik feature that plausibly trusts something it shouldn't,
simple to follow, and lands on something the room can see.

## Lessons (proposed lineup)

Every lesson has Vulnerable, Naive and Fixed modes and the usual five steps; Naive is a plausible half-measure.

| # | id (working) | system | the integrity failure | lands on |
|---|---|---|---|---|
| 1 | `unsigned-cookie` | shop or portal | a base64 JSON cookie carries the customer's role, unsigned | the back office opens for Anna (Victim) |
| 2 | `unsigned-webhook` | shop | the payment provider's webhook `POST /webhooks/payment` is not authenticated | Anna's order shows Paid on her Orders page (Victim) |
| 3 | `script-without-sri` | shop + a writable "CDN" | checkout loads a third-party script with no SRI from a CDN the attacker can write to | a card skimmer sends the typed card number to the collector (Victim, then `loot/oob`) |
| 4 | `insecure-deserialization` | portal | a real vulnerable Node package (`node-serialize`) deserializes a cookie | the payload's command output lands on the collector's Callbacks page (not blind) |
| 5 | `dependency-confusion` | intranet "Deploy" page + a local npm registry | the build resolves an internal package name from the public registry | the Deploy page's build log shows the attacker package's `postinstall` output |
| 6 | `unsigned-update` | intranet appliance or desktop agent | an "auto-update" fetched over plain HTTP and run without a signature check, substituted through A02's hotel Wi-Fi proxy | the updated agent's status page shows the attacker's version and output |

The JWT-signature item from the catalogue is dropped (it duplicates A02's `jwt-alg-none`). Teaching order is the
builder's call (simplest first). If a lesson's infrastructure proves too heavy in its spike (registry, CDN, update
path), it drops to the backlog rather than being faked.

## Decisions

- **No fake demos, real landings**, as in A01–A06.
- **Code-execution lessons (4, 5, 6) end on a fixed command set** whose output is a page the room sees (the
  Callbacks page or the target's own log/status page); no interactive shell, no reverse shell. Callbacks reach only
  the attacker box.
- **New services** (registry, CDN) sit behind an `a08` Compose profile using the A06 profile machinery, hardened
  like targets, no published port, fixed `nordvik` addresses below .128 (or a dedicated internal network where
  egress must be confined).
- **Old or vulnerable packages** are pinned by version and hash; no Dependabot ignore rules (owner, 2026-12-03).
- **If a safety check refuses a lesson's content while building, that lesson pauses** (backlog entry); nothing is
  reworded to get past it, and the other lessons proceed.

## Constraints (unchanged)

Containment is a hard invariant; the presenter is not vulnerable; VULNERABLE ON PURPOSE + nosemgrep; stack tests
prove the attack on Vulnerable, the bypass on Naive, both failing on Fixed; Demo budget R1; no version bump.

## Left to the builder (the plan)

Systems and pages per lesson, Naive bypasses, the CDN's write path for the attacker, the registry (Verdaccio or a
stand-in), how the Deploy page builds on demand, how the update path goes through the Wi-Fi proxy, and the
package versions.
