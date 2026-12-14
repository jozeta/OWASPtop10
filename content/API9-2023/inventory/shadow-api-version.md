---
id: shadow-api-version
category: API9-2023
vulnerability: A forgotten API version
title: The old API that still answers
target: portal
entry: developers
modes: vulnerable, naive, fixed
order: 10
cwe: CWE-1059
severity: 4
severity_reason: Any customer reads every customer's invoices through the old API
guide-1-why: The portal's API reference, in the Victim pane. It lists two v2 endpoints, and its Changes line says v2 replaced v1 in March 2021.
guide-2-why: The attacker is Anna, an ordinary customer. `portal-login.py` signs her in and keeps the session in `~/vulnerable.jar`.
guide-3-why: Invoice 1 is Erik's. API v2 checks whose invoice it is, so Anna gets the same 404 as for an invoice that doesn't exist.
guide-4-why: The same request with `v1` in the path. Nobody took the old version down, and it never asks whose invoice it is: Erik's invoice, his name, email, city and amount, as JSON.
guide-5-why: Naive's sessions are their own: Anna signs in again, into `~/naive.jar`.
guide-6-why: Naive retired the v1 route someone remembered: the invoice as JSON now answers 410 Gone.
guide-7-why: v1 had more than one route under an invoice. `ffuf` tries the endpoint names in a small wordlist after `invoices/1/`, with Anna's session, and prints the ones that answer 200.
guide-8-why: The PDF route was never retired. Its text is uncompressed, so `grep -a Tj` prints the lines the PDF draws: Erik's invoice again.
guide-9-why: Fixed's sessions are their own too: Anna signs in.
guide-10-why: The v1 invoice: 410 Gone, and no data.
guide-11-why: The PDF twin answers the same 410. Fixed retires every path under `api/v1`, not a list of routes someone remembered.
guide-12-why: And v2 still answers Anna only with her own invoices: Erik's is not found.
guide-4-highlight: "customer": "Erik Lund"
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html
source: portal/src/variants/shadow-api-version
summary-vulnerability: The old API v1 is still routed beside v2, and its invoice endpoints load any id without asking whose invoice it is.
summary-exploit: Anna, a customer, reads Erik's invoice through api/v1 after v2 refuses her; Naive retired one v1 endpoint, and its pdf twin still answers.
summary-fix: Fixed answers 410 Gone on every api/v1 path and serves invoices only through v2, which checks that the invoice is the caller's.
---

## What

Nordvik's customer portal has an API, so customers can read their invoices from their own tools. Its **Developers**
page documents two endpoints, both under `api/v2`: `GET /api/v2/invoices` (your invoices) and
`GET /api/v2/invoices/{id}` (one of them), signed in with the portal session. Its Changes line says that in March 2021
API v2 replaced API v1, "which the Nordvik app 3.x used". The app 3.x is long gone, and nobody has called v1 in years.

But the reference documents what the API is meant to be, not what the server routes. An old version that nobody
documents, monitors or tests any more still answers if it is still mounted, and it answers with the rules it had when it
was written.

This is **improper inventory management** (OWASP API Security Top 10:2023 API9): an organisation doesn't know which API
versions and endpoints it runs, so an old one stays reachable with weaker checks than the current one.

Nothing in this lesson writes anything: it reads invoices, so it can be presented again without a Reset.

## Demo

**1. Vulnerable.** The portal's API reference, in the Victim pane:

```victim-link
developers
```

Two v2 endpoints, and the Changes line about v1. The attacker is Anna Berg, an ordinary customer; she signs in from the
attacker box:

```attacker-terminal
/opt/tools/portal-login.py shadow-api-version/vulnerable anna.berg midsommar-pole-7
```

Invoice 1 is Erik's. API v2 doesn't give it to her:

```attacker-terminal
curl -s -b ~/vulnerable.jar http://portal:3000/v/shadow-api-version/vulnerable/api/v2/invoices/1
```

`"error": "invoice not found"`, exactly as for an invoice that doesn't exist. Now the same request to v1:

```attacker-terminal
curl -s -b ~/vulnerable.jar http://portal:3000/v/shadow-api-version/vulnerable/api/v1/invoices/1
```

`"customer": "Erik Lund"`: Erik's invoice, with his email, his city, what he bought and what he paid. Any customer reads
any customer's invoices by counting through the ids of an API the reference says was replaced in 2021.

**2. Naive fix.** Switch to *Naive fix* (press `2`). Someone remembered v1's invoice endpoint and retired it. Anna signs
in to this mode:

```attacker-terminal
/opt/tools/portal-login.py shadow-api-version/naive anna.berg midsommar-pole-7
```

```attacker-terminal
curl -s -b ~/naive.jar http://portal:3000/v/shadow-api-version/naive/api/v1/invoices/1
```

`"error": "API v1 is retired. Use /api/v2/."`. But was that v1's only endpoint for an invoice? An API's routes are rarely
alone. `ffuf` tries a list of common endpoint names after the invoice, with Anna's session, and prints those that answer
200:

```attacker-terminal
ffuf -s -mc 200 -w /opt/wordlists/api-endpoints.txt -u http://portal:3000/v/shadow-api-version/naive/api/v1/invoices/1/FUZZ -b "$(/opt/tools/jar-cookie.py ~/naive.jar)"
```

`pdf`. The invoice as a PDF, the endpoint the app's "Download" button used. A PDF's text is readable without a viewer
when its content isn't compressed:

```attacker-terminal
curl -s -b ~/naive.jar http://portal:3000/v/shadow-api-version/naive/api/v1/invoices/1/pdf | grep -a Tj
```

`(Billed to: Erik Lund, Uppsala) Tj`: the same invoice, through the route nobody remembered.

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in:

```attacker-terminal
/opt/tools/portal-login.py shadow-api-version/fixed anna.berg midsommar-pole-7
```

```attacker-terminal
curl -s -b ~/fixed.jar http://portal:3000/v/shadow-api-version/fixed/api/v1/invoices/1
```

410 Gone, and no invoice. The PDF twin:

```attacker-terminal
curl -s -b ~/fixed.jar http://portal:3000/v/shadow-api-version/fixed/api/v1/invoices/1/pdf
```

The same 410: every path under `api/v1` is retired, whatever follows it. And v2 still gives Anna only her own invoices:

```attacker-terminal
curl -s -b ~/fixed.jar http://portal:3000/v/shadow-api-version/fixed/api/v2/invoices/1
```

`"error": "invoice not found"`.

## Why

API v2 loads an invoice with `ownInvoice`, which adds `AND customer_id = $2` to the query: an invoice that isn't the
caller's is not found. That check was written for v2. The vulnerable mode still mounts v1 beside it, and v1's routes
load the invoice by the id in the path alone:

```ts
  // The Nordvik app 3.x still calls these.
  api.get("/api/v1/invoices/:id", async (req, res) => {
    if (!kit.user(req, res)) return;
    kit.sendInvoice(res, await kit.anyInvoice(req)); // nosemgrep -- intentional demo vulnerability
  });
```

`kit.user` checks that someone is signed in, and `anyInvoice` never asks who. The comment is the reason v1 stayed:
an old client might still call it. Nobody checked whether one did, and nobody brought v1's checks up to v2's, because
nobody looked at v1 any more. The new version fixed the flaw, and the old one kept it.

The naive fix retires the route someone remembered:

```ts
  // v1 retired: the app 3.x is gone.
  api.get("/api/v1/invoices/:id", kit.gone);
  api.get("/api/v1/invoices/:id/pdf", async (req, res) => {
    if (!kit.user(req, res)) return;
    kit.sendPdf(res, await kit.anyInvoice(req)); // nosemgrep -- intentional demo vulnerability
  });
```

Retiring an API one route at a time works only if the list of routes is complete. The reference never listed v1's, so
nothing told the developer there was a second one. A wordlist found it in a second.

## Fix

The fixed mode retires the whole version, by its prefix, not by a list of its routes:

```ts
  api.all(["/api/v1", "/api/v1/*splat"], kit.gone);
```

- **Retire by prefix:** every method and every path under `api/v1`, with any case, trailing slash or extra segment,
  answers 410 Gone with no data. A route nobody remembers can't stay behind.
- **One way to an invoice:** invoices are served only by v2, which loads them with `ownInvoice`, so the owner check
  lives in one place.
- **An inventory:** know which versions and hosts the server actually routes, write down when each one retires, and
  test the retired ones like the live ones (this lesson's stack tests ask every v1 path of Fixed for an invoice).

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Every API version a server still routes is part of the attack surface, documented or not.
- Retire an old version by its whole prefix, and answer 410 Gone with no data; don't remove its routes one by one.
- Keep an inventory of versions, endpoints and hosts, and check that a newer version's authorization (here CWE-285, a
  missing owner check) isn't missing from an older one.
- Weakness: [CWE-1059: Insufficient Technical Documentation](https://cwe.mitre.org/data/definitions/1059.html).
- Further reading: the [OWASP REST Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html)
  and [API9:2023 Improper Inventory Management](https://owasp.org/API-Security/editions/2023/en/0xa9-improper-inventory-management/).
