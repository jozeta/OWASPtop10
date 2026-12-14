# OWASP API Security Top 10 lab: design

The owner's pick of 2026-12-07 ("add 1,2,3": the API Security Top 10 (2023) lab, "reuse portal/shop APIs and
A01/A07/A10 lessons by id, new lessons where needed; no new infrastructure"), built under the owner's standing
direction ("continue with the plans and build, dont stop to ask me questions"). Choices the owner did not make are
marked **call** with the reason.

## Intent

API developers think in endpoints, tokens and JSON, not in the web Top 10's pages. A presenter giving an API talk
should find the ten API Security categories on the home page, each with lessons, mostly the attacks the room already
knows from the OWASP labs, retold as API flaws, plus new lessons where the API list has no web counterpart.

## The list (verified on api-security.owasp.org, 2026-12-14)

API1:2023 Broken Object Level Authorization · API2:2023 Broken Authentication · API3:2023 Broken Object Property
Level Authorization · API4:2023 Unrestricted Resource Consumption · API5:2023 Broken Function Level Authorization ·
API6:2023 Unrestricted Access to Sensitive Business Flows · API7:2023 Server Side Request Forgery · API8:2023 Security
Misconfiguration · API9:2023 Improper Inventory Management · API10:2023 Unsafe Consumption of APIs. Pages:
`https://owasp.org/API-Security/editions/2023/en/0xa<n>-<slug>/` (`0xaa-` for API10; the owasp.org form redirects to
api-security.owasp.org, linked as the other labs link owasp.org).

## Goals

- A third entry in `LABS`, "OWASP API Security Top 10 lab", edition "2023 edition", after the 2025 lab: ten
  categories with ids **`API1-2023` … `API10-2023`** shown as `API1:2023` (**call**, the 2025 lab's pattern), icons
  reused by theme, owasp.org links.
- **Cross-listing as the 2025 lab does** (`Category.lessons`), with one difference: the API lab lists a **subset**
  (only lessons that are API attacks). Each lesson appears at most once in the lab; every listed id must exist; the
  "every live lesson is mapped" test stays specific to the 2025 lab.
- **Two new lessons** where the API list is new ground (below), each with its own content folder under its API
  category and the full lesson rules.
- **Three labs, not two:** everything Task 2/3 of the 2025 lab built for "the other lab" becomes "every other lab":
  - the lesson page lists every other listing ("In the 2025 edition: A01:2025 …" and "In the API Security Top 10:
    API1:2023 …"), fixing the deferred T2-M2;
  - the Agenda page's toggle gains a third option, "API Security 2023"; lessons the chosen lab doesn't list appear in
    a final "Not in this lab" group, so every lesson keeps exactly one visible checkbox (the deferred T3-M2 concern);
  - the lesson index carries each lab's place per lesson; the talk rows and the presenter window show the home label
    and every other code ("A01 Broken Access Control · A01:2025 · API1:2023").

## Non-goals and anti-goals

- No copy of any lesson, no change to an existing lesson's URL, fences or behaviour.
- No new service, port, network or profile (owner: "no new infrastructure").
- No lesson that degrades the shared stack (no real resource exhaustion: API4's lesson spends a stand-in's money, not
  the stack's CPU).
- No version bump.

## Mapping (**call**; "API attack" = the flaw is in an HTTP API's request/response handling)

| API category | lessons, by id |
|---|---|
| API1:2023 | `idor-invoice-id`, `horizontal-password` |
| API2:2023 | `jwt-alg-none`, `jwt-weak-secret`, `credential-stuffing`, `predictable-reset-token`, `mfa-code-brute-force`, `mfa-step-skipped` |
| API3:2023 | `idor-uuid-leak` (excessive data exposure: the browser filters the API's rows), `mass-assignment`, `client-trusted-price` |
| API4:2023 | new `sms-cost-amplification` |
| API5:2023 | `vertical-admin-api`, `missing-function-check` |
| API6:2023 | `coupon-stacking`, `gift-card-race`, `checkout-step-skip`, `points-after-refund` |
| API7:2023 | the 8 SSRF lessons |
| API8:2023 | `cors-reflect-origin`, `verbose-errors`, `token-in-localstorage` |
| API9:2023 | new `shadow-api-version` |
| API10:2023 | `unsigned-webhook` (the shop trusts a payment provider's callback), `unsigned-update` (the laptop trusts the update feed's answer) |

(The builder may move a lesson where its code shows a better fit; each move is a ruling.)

## The two new lessons (**call**; the spike may refine)

1. **`sms-cost-amplification`** (portal, API4, CWE-770): the portal's API sends a sign-in code by SMS through a paid
   SMS provider stand-in that bills per message (a page of the existing `partner` stand-in, Host-routed, in the
   `internet` network's existing aliases or a new alias on the same container; **no new service**). Vulnerable has
   no limit, so a loop of `curl` calls runs up Nordvik's SMS bill, visible on the provider's own billing page
   (bounded: the stand-in caps messages per mode, so the lab never grows without bound). Naive limits per IP
   address, and the attacker rotates `X-Forwarded-For` the API trusts. Fixed limits per account and per number with
   a daily budget, and the bill stops.
2. **`shadow-api-version`** (portal, API9, CWE-1059/CWE-285): the documented `api/v2/…` checks that the invoice
   belongs to the caller; the old `api/v1/…` that the mobile app once used is still routed and doesn't. The attacker
   finds it (the API docs page or a wordlist) and reads another customer's invoice through v1. Naive "retires" v1 by
   hiding it from the docs and the gateway's list but leaves the route answering under another path form
   (e.g. `api/V1/` or `api/v1.0/`). Fixed removes v1 (410 Gone) and serves only v2.

Both follow every lesson rule (per-mode state, `reset-before` where state stays, five steps, every
`guide-<n>-why`, highlights, the three summaries, R1, the quote test, stack tests per mode, a browser row,
VULNERABLE ON PURPOSE + nosemgrep, "it has to feel real"). A lesson a safety check refuses pauses (backlog), never
reworded.

## Constraints (unchanged)

Containment is a hard invariant; the presenter is not vulnerable; `frame.js` byte-identical; targets light only; no
version bump.

## Left to the builder (the plan)

How "every other lab" is generalised (the lesson index's attributes, `placeLabel`, the grouping toggle's stored value
and its fallback); the exact mapping after reading each lesson's code; the SMS stand-in's routes, bill page, caps and
reset; v1's exact routes and Naive's alternate path; seeds, resets, teaching order and the stack and browser rows;
docs.

## Builder check answers (2026-12-14, decided under the owner's standing direction)

1. **The SMS provider lives on `vendors` (call).** `vendors` is already "the third parties, routed by `Host`" on
   `nordvik`, so the portal reaches it with no containment change; the lesson says `needs: vendors` (profile `a08`),
   as A08's lessons do. The room sees the bill where Nordvik would: the portal back office's **Messaging costs** page,
   which reads the provider's usage API (an admin sign-in in the Victim pane). The provider keeps per-mode counters in
   memory, capped (e.g. 500 messages per mode), cleared by its `__reset` and by the portal's Reset (`resetsWith`).
2. **Naive v1 is "retired" one endpoint at a time (call).** Naive answers 410 Gone on `api/v1/invoices/:id`, but the
   old mobile app's `api/v1/invoices/:id/pdf` is still routed with no ownership check, so the lesson's point is the
   forgotten inventory, not a case trick (`vertical-admin-api` already teaches the case-sensitive prefix). Fixed
   unmounts v1 entirely (every `api/v1/…` is 410) and serves the single-invoice read only on `api/v2`, with the
   ownership check. The v2 single-invoice endpoint is new code in the lesson's folder.
3. **The mapping rule is "the attack is an HTTP request whose handling is the flaw" (call).** Changes from the table:
   `token-in-localstorage` and `unsigned-update` are dropped (client storage; an update channel), so API8 is
   `cors-reflect-origin` and `verbose-errors`, and API10 is `unsigned-webhook`. `idor-invoice-id` and
   `horizontal-password` stay in API1 (a client-supplied object id the server trusts). The four A04 lessons stay in
   API6 (automated or out-of-order use of a business flow: repeated coupons, parallel gift-card spends, a skipped
   payment step, refund-then-keep-points). `fail-open-authorization` joins API5 (a function-level check that fails
   open). No third new lesson.
4. **The SMS endpoint (call).** `POST api/sign-in/sms` with `{ "customer": "<name>" }`, before sign-in, sends a code
   to that customer's stored number (new seeded numbers in the lesson's own per-mode table; the attacker never picks
   the number, so no premium-number pumping). Vulnerable: no limit. Naive: 5 per minute per client address, taken
   from `X-Forwarded-For` (a per-variant sub-app with `trust proxy`, as the shop's `unsigned-webhook` Naive does), so
   a rotating header defeats it. Fixed: 3 per customer per 15 minutes and a 20-message daily budget per mode, the
   socket's address only. The bill page itemises messages per customer and the cost.
5. **The two new lessons are listed only in the API lab (call)**; the 2021 and 2025 groupings show them in "Not in
   this lab". `presenter/shared/category-label.ts`'s pattern is widened to `API<n>-<year>` (label `API1:2023`).
