---
id: unsigned-webhook
category: A08
vulnerability: Webhook integrity
title: A payment webhook nobody authenticated
target: shop
entry: orders
modes: vulnerable, naive, fixed
order: 20
cwe: CWE-345
severity: 4
severity_reason: Any customer marks their own orders paid without paying
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-6-field: customer
guide-7-field: secret
guide-7-submit: default
guide-12-field: customer
guide-13-field: secret
guide-13-submit: default
guide-1-why: Anna Berg is an ordinary customer. She signs in to the shop in her own browser.
guide-2-why: Her password. My account opens.
guide-3-why: Her Orders page: order 1042, 1 290 SEK, "Awaiting payment". It ships once Fjordpay, the shop's payment provider, tells the shop the money arrived.
guide-4-why: Fjordpay tells the shop with a POST to `webhooks/payment`, and its docs show the event. Anna sends one herself from her terminal, without paying a krona. The shop answers `{"received":true}`.
guide-5-why: The Orders page again: "Paid · Ready to ship". The shop took her JSON for Fjordpay's word, because nothing in the request proves who sent it.
guide-6-why: The naive fix accepts events only from Fjordpay's published addresses. Sign in again in this mode.
guide-7-why: The same password. Each mode has its own sessions.
guide-8-why: Order 1042 awaits payment in this mode too.
guide-9-why: The same curl: `403 {"error":"unknown sender"}`. The request comes from Anna's address, not Fjordpay's.
guide-10-why: The same event with `X-Forwarded-For: 198.51.100.80`, Fjordpay's address. The webhook trusts that header for the sender's address, and anyone can write it: `{"received":true}`.
guide-11-why: "Paid · Ready to ship" again. The address check read the caller's own claim.
guide-12-why: Fixed checks a signature Fjordpay puts on every event. Sign in once more.
guide-13-why: And the password.
guide-14-why: The plain curl: `400 {"error":"invalid signature"}`. There is no `Fjordpay-Signature` header, and Anna cannot make one without Fjordpay's secret.
guide-15-why: The spoofed address changes nothing: the shop no longer asks where a request comes from, only whether Fjordpay signed it. `400 {"error":"invalid signature"}` again.
guide-16-why: Order 1042 still awaits payment. An event Fjordpay really signs still marks it paid, once.
summary-vulnerability: The shop marks an order paid on any `payment.succeeded` POST to the webhook, with no check that Fjordpay sent it.
summary-exploit: Anna posts the event herself and her unpaid order #1042 becomes Paid and ready to ship.
summary-fix: Fixed verifies Fjordpay's HMAC signature over the raw body, the timestamp, the amount and that the event is new.
guide-5-highlight: Paid · Ready to ship
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html
source: shop/src/variants/unsigned-webhook
---

## What

Nordvik's shop takes card payments through **Fjordpay**. The customer pays on Fjordpay's page, and Fjordpay then
tells the shop: it sends a **webhook**, a `POST` to the shop's `webhooks/payment` with a small JSON event, and the
shop marks the order paid and ships it. Fjordpay's docs show the event, the path is the same in every shop, and the
endpoint has to be reachable from the internet, or Fjordpay could not call it.

So anyone can call it. If the shop never checks that an event really came from Fjordpay, a request is trusted
because of what it says. This is **insufficient verification of data authenticity**: a message that decides what
happens to money, accepted without proof of who wrote it.

The attacker is Anna Berg, an ordinary customer. The Victim pane is her own browser, and her terminal sends the
event.

## Demo

**1. Vulnerable.** Anna signs in:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

and opens her orders:

```victim-link
orders
```

Order **#1042**, 1 290 SEK, **Awaiting payment**. She has not paid. Fjordpay's docs show the event it sends when a
payment arrives; she writes it herself and posts it to the shop:

```attacker-terminal
curl -s -X POST -H 'Content-Type: application/json' -d '{"id":"evt_1042","event":"payment.succeeded","order":1042,"amount":1290}' http://10.68.0.11:3000/v/unsigned-webhook/vulnerable/webhooks/payment
```

`{"received":true}`. Her orders again:

```victim-link
orders
```

**Paid · Ready to ship.** The trace shows `webhook from 10.68.0.20 … marked paid`: the shop never asked Fjordpay
anything; it believed the request.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The team now accepts events only from the addresses Fjordpay's
docs publish. Sign in again:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

```victim-link
orders
```

Order #1042 awaits payment here too. The same curl:

```attacker-terminal
curl -s -X POST -H 'Content-Type: application/json' -d '{"id":"evt_1042","event":"payment.succeeded","order":1042,"amount":1290}' http://10.68.0.11:3000/v/unsigned-webhook/naive/webhooks/payment
```

`{"error":"unknown sender"}`, a 403: Anna's address is not Fjordpay's. But the shop learns the sender's address
from the request, and a proxy in front of a shop passes the client's address on in `X-Forwarded-For`. Anna writes
that header herself:

```attacker-terminal
curl -s -X POST -H 'Content-Type: application/json' -H 'X-Forwarded-For: 198.51.100.80' -d '{"id":"evt_1042","event":"payment.succeeded","order":1042,"amount":1290}' http://10.68.0.11:3000/v/unsigned-webhook/naive/webhooks/payment
```

`{"received":true}`.

```victim-link
orders
```

**Paid · Ready to ship.** The trace shows `req.ip 198.51.100.80` for a request from `10.68.0.20`.

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

Both curls again:

```attacker-terminal
curl -s -X POST -H 'Content-Type: application/json' -d '{"id":"evt_1042","event":"payment.succeeded","order":1042,"amount":1290}' http://10.68.0.11:3000/v/unsigned-webhook/fixed/webhooks/payment
```

```attacker-terminal
curl -s -X POST -H 'Content-Type: application/json' -H 'X-Forwarded-For: 198.51.100.80' -d '{"id":"evt_1042","event":"payment.succeeded","order":1042,"amount":1290}' http://10.68.0.11:3000/v/unsigned-webhook/fixed/webhooks/payment
```

`{"error":"invalid signature"}`, twice. The shop no longer asks where a request comes from, only whether Fjordpay
signed it.

```victim-link
orders
```

Order #1042 still awaits payment. When Fjordpay sends the real event, signed, it is marked paid, once.

## Why

`vulnerable.ts` reads the event and believes it:

```ts
const event = parseEvent(rawBody);
return event ? { ok: true, event } : INVALID_EVENT;
```

- `parseEvent` checks that the JSON has the right shape. It cannot tell who wrote it: Fjordpay, or a customer with
  `curl`. The endpoint is public by necessity, so its input is the internet's.
- The amount in the event is not even compared with the order: a forged event with `"amount":1` pays as well.

The naive fix checks the caller's address:

```ts
const FJORDPAY_IPS = ["198.51.100.80"];
hook.set("trust proxy", true);
if (!FJORDPAY_IPS.includes(req.ip ?? "")) return { ok: false, status: 403, error: "unknown sender" };
```

- With `trust proxy` set to `true`, Express takes `req.ip` from the **left-most** `X-Forwarded-For` entry. A proxy
  appends the address it saw to whatever the client sent, so the left-most entry is the client's own claim.
- `true` trusts every hop, even when there is no proxy at all. Here the request came straight from Anna's box.
- And an address list is a weak proof even when read correctly: a provider's addresses change, and are shared
  with every other customer of the same cloud.

## Fix

`fixed.ts` checks a signature that only Fjordpay can make, before it reads the event:

```ts
const SECRET = randomBytes(32);
const mac = (t: string, rawBody: Buffer) => createHmac("sha256", SECRET).update(`${t}.`).update(rawBody).digest();
if (!signed || !timingSafeEqual(Buffer.from(signed[2]!, "hex"), mac(signed[1]!, rawBody))) return { ok: false, status: 400, error: "invalid signature" };
if (Math.abs(Date.now() / 1000 - Number(signed[1])) > TOLERANCE_S) return { ok: false, status: 400, error: "timestamp outside the tolerance" };
if ((await ledger.total(event.order)) !== event.amount) return { ok: false, status: 400, error: "amount does not match the order" };
if (!(await ledger.firstTime(event.id))) return { ok: false, status: 409, error: "event already processed" };
```

- **A signature over the raw body.** Fjordpay and the shop share a secret from Fjordpay's dashboard. Fjordpay sends
  `Fjordpay-Signature: t=<time>,v1=<HMAC-SHA-256 of "<t>.<body>">`, and the shop computes the same MAC over the
  bytes it received, not over re-serialised JSON, and compares in constant time.
- **A timestamp in the signature.** The time is signed with the body, and an event more than 5 minutes away is
  refused, so a captured event can't be sent again next week.
- **Each event once.** The shop remembers event ids it has taken (for 10 minutes, longer than the window), so a
  replay inside the window is refused too.
- **The order's own amount.** Even a genuine event pays only the order it names, for its total.
- No address list, and no `trust proxy`. If a shop sits behind its own proxy, `trust proxy` names that proxy's
  address or hop count, never `true`, and is still no proof of who sent a webhook.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A webhook endpoint is public. Anything in its request, the JSON, the headers and the claimed address, comes from
  whoever calls it.
- An IP allowlist behind `trust proxy: true` checks a header the caller writes.
- Verify the provider's signature over the raw body with the shared secret, in constant time, before acting; sign a
  timestamp with it and refuse old events; take each event id once; check the amount against your own order.
- Weakness: [CWE-345: Insufficient Verification of Data Authenticity](https://cwe.mitre.org/data/definitions/345.html);
  the naive fix is [CWE-290: Authentication Bypass by Spoofing](https://cwe.mitre.org/data/definitions/290.html).
- Further reading: the [OWASP REST Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html).
