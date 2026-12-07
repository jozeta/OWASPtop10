---
id: cors-reflect-origin
category: A05
vulnerability: CORS
title: The account API trusts any origin
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 70
cwe: CWE-942
severity: 3
severity_reason: Any site Erik visits reads his account and refund details
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-5-field: customer
guide-6-field: secret
guide-6-submit: default
guide-10-field: customer
guide-11-field: secret
guide-11-submit: default
guide-1-why: Erik signs in to the customer portal, as he does every month.
guide-2-why: His password. He lands on the Overview, whose account widget reads `api/account`: his name, city, refund account and open invoices.
guide-3-why: Erik opens a "check your refund" offer from Nordvik Outlet, the attacker's site. Its script asks the portal's `api/account` with his cookie. The API answers with `Access-Control-Allow-Origin` set to the attacker's origin and credentials allowed, so the page reads his account.
guide-4-why: The attacker's Callbacks page: the script sent Erik's customer name and refund account home, one line per visitor.
guide-5-why: The naive fix checks the origin, but on the preflight only. Sign in again in this mode:
guide-6-why: The same password. Each mode has its own sessions.
guide-7-why: The same offer. Its request copies the widget's, X-Requested-With included, so the browser asks first (a preflight). The answer names no origin, and the page cannot reach the account.
guide-8-why: The attacker drops the header. A plain GET is a simple request: no preflight, and its answer still echoes the origin with credentials. The page greets Erik again.
guide-9-why: The Callbacks page: Erik's refund account arrived from the simple request.
guide-10-why: Fixed allows exactly the partner dashboard's origin, on every answer. Sign in once more:
guide-11-why: And the password.
guide-12-why: The copied request: the preflight names no origin, so the browser never sends it.
guide-13-why: The simple request: the portal answers, but names no origin, so the browser keeps the answer from the attacker's page.
summary-vulnerability: `api/account` echoes any `Origin` back with credentials allowed, so any site can read it with the visitor's cookie.
summary-exploit: The attacker's page reads Erik's refund account from `api/account` with his cookie and sends it home to the Callbacks page.
summary-fix: One exact allowlist decides the preflight and every answer, so an unknown origin gets no CORS headers.
guide-3-highlight: Your refunds go to SE00 1111 2222 3333 4444 5555.
guide-4-highlight: SE0011112222333344445555
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html
source: portal/src/variants/cors-reflect-origin
---

## What

The customer portal's Overview has an account widget: it reads `api/account` and shows the customer's name,
city, refund account and open invoices. Nordvik's partner dashboard, on its own origin, needed the same API.
Another origin may read a credentialed answer only if the answer says so with **CORS** headers, so the API was
set up to answer `Access-Control-Allow-Origin` with whatever `Origin` the request brings, and
`Access-Control-Allow-Credentials: true`.

That is a **CORS policy that reflects any origin with credentials**. Every website becomes a trusted partner:
any page a signed-in customer visits can read their account with their own cookie, and send it anywhere.

Here the Victim pane is Erik's browser. He signs in to the portal, then visits the attacker's page.

## Demo

**1. Vulnerable.** Erik signs in. The customer name:

```victim
erik.lund
```

and his password:

```victim
lingonberry-2021
```

His Overview opens, and its account widget shows his refund account. Then Erik opens an offer from Nordvik
Outlet, the attacker's site:

```attacker-web
csrf/cors-account
```

"Hi Erik Lund! Your refunds go to SE00 1111 2222 3333 4444 5555." The page's script asked the portal's
`api/account` with Erik's cookie. Its request sends `X-Requested-With`, as the widget's does, so the browser
asked first with a preflight, and the portal answered both with the attacker's origin and credentials allowed.
The trace shows `cors: preflight from http://127.0.0.1:8091 → allowed`, then `cors: GET api/account from
http://127.0.0.1:8091 → allowed with credentials`. The script also sent what it read home:

```attacker-web
loot/oob
```

The attacker's Callbacks page has the row `/oob/vulnerable/refund/erik.lund/SE0011112222333344445555`: Erik's
customer name and refund account, from his own browser.

**2. Naive fix.** Switch to *Naive fix* (press `2`) and sign in again:

```victim
erik.lund
```

```victim
lingonberry-2021
```

The same offer:

```attacker-web
csrf/cors-account
```

"We could not reach your Nordvik account." The trace shows `cors: preflight from http://127.0.0.1:8091 →
refused (not on the list)`: the preflight now names no origin, so the browser never sent the request. But the
check is on the preflight only. The attacker's second page sends the same request without `X-Requested-With`:

```attacker-web
csrf/cors-account-simple
```

A plain GET is a *simple* request: the browser sends it at once, with no preflight. The answer still echoes
the origin with credentials, and the page greets Erik again. The trace shows only `cors: GET api/account from
http://127.0.0.1:8091 → allowed with credentials`.

```attacker-web
loot/oob
```

The same row, under `/oob/naive/`.

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in:

```victim
erik.lund
```

```victim
lingonberry-2021
```

The copied request:

```attacker-web
csrf/cors-account
```

and the simple one:

```attacker-web
csrf/cors-account-simple
```

Both say "We could not reach your Nordvik account." The trace shows `refused (not on the list)` for the
preflight and for the GET. The portal still answered the GET, but its answer names no origin, so the browser
kept it from the attacker's page. Erik's own Overview still shows his account, and the partner's origin,
`https://partners.nordvik.example`, still gets its answer.

## Why

`vulnerable.ts` answers every origin with that origin, on the preflight and on the answer:

```ts
preflight: (origin) => origin,
response: (origin) => origin,
```

- `Access-Control-Allow-Origin` with credentials is a statement: "this origin may read the customer's data with
  the customer's cookie". Echoing the request's `Origin` makes that statement for every origin there is.
- The browser enforces CORS, and it trusts the server's answer. The attacker needs no bug in the browser, only a
  customer who is signed in and visits a page.
- Every `127.0.0.1` port is the same *site* but not the same *origin*. CORS is about origins, so the attacker's
  8091 is foreign to the portal's 8082. The `Lax` cookie goes along because the two are the same site; across
  sites, an API used by a partner's dashboard has a `SameSite=None` cookie, and the attack is the same.

The naive fix checks the origin on the preflight only, and still echoes it on the answer:

```ts
preflight: (origin) => (origin && TRUSTED.includes(origin) ? origin : undefined),
response: (origin) => origin,
```

- A preflight happens only for requests that are not "simple": a custom header like `X-Requested-With`, a
  `Content-Type` such as `application/json`, a method other than GET, HEAD or POST. A plain GET with a cookie
  has none.
- What the browser checks on the actual answer is that answer's own `Access-Control-Allow-Origin`. The preflight
  was never the gate.

## Fix

`fixed.ts` decides every answer, the preflight and the answer itself, with one exact allowlist:

```ts
const allowlisted = (origin: string | undefined) => (origin && TRUSTED.includes(origin) ? origin : undefined);
preflight: allowlisted,
response: allowlisted,
```

- **An exact allowlist.** The whole `Origin` string is compared with the list (`https://partners.nordvik.example`).
  No prefix, suffix or regular-expression match: those let `https://partners.nordvik.example.evil.example` or
  `http://127.0.0.1:8082.evil.example` through. Never allow `null`: sandboxed frames and local files send it.
- **On every answer.** The preflight is only a question; the answer that carries the data must make the same
  decision.
- **Credentials only for origins you trust completely.** A page on an allowed origin can read everything its
  visitor can. Without credentials, a reflected origin reads only what needs no session.
- **`Vary: Origin`.** The answer depends on the request's origin, so every answer says so, and no cache hands one
  origin's answer, with its `Access-Control-Allow-Origin`, to another.
- **CORS decides who may read, not who may send.** A refused origin's request still reaches the server with the
  cookie; only its answer is withheld. An API that changes state needs CSRF defences of its own (a session-bound
  token and an exact `Origin` check), whatever its CORS headers say.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- `Access-Control-Allow-Origin` echoing the request's `Origin`, with `Access-Control-Allow-Credentials: true`,
  lets every website read your users' data with their cookies.
- The preflight is not the gate: simple requests have none, so check the origin on every answer.
- Allow an exact list of origins, compared as whole strings; never `null`; send `Vary: Origin`.
- Same site is not same origin: a `SameSite` cookie does not stop a reading request from another port or
  subdomain.
- Weakness: [CWE-942: Permissive Cross-domain Policy with Untrusted Domains](https://cwe.mitre.org/data/definitions/942.html).
- Further reading: the [OWASP HTML5 Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html) (Cross Origin Resource Sharing).
