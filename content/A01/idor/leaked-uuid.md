---
id: idor-uuid-leak
category: A01
vulnerability: Insecure direct object reference
title: Unguessable invoice ids, leaked by the portal's own API
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 20
cwe: CWE-639
severity: 4
severity_reason: The portal's own API hands every customer's invoices to any signed-in customer
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html
source: portal/src/variants/idor-uuid-leak
---

## What

After the last IDOR report, Nordvik moved its invoice pages from `invoices/4` to
`invoice/<uuid>`: a random 128-bit id like `3f2a…-…`. "Nobody can guess those." That's true. But
nobody needs to guess them if the portal hands them out.

The portal's new **Overview** page has an "Open invoices" widget. The browser fetches
`api/invoices?status=open`, a JSON list, and shows the rows that belong to the signed-in customer.
The filtering happens **in the browser**: the API itself returns every customer's open invoices,
each with its UUID. Anyone who opens the API's address, or looks at the browser's network tab, has
the ids of other customers' invoices, and the invoice page loads any invoice by its UUID.

This is still an **insecure direct object reference**. A hard-to-guess id only hides the object; it
doesn't decide who may read it.

## Demo

**1. Vulnerable.** Sign in to the portal in the Victim pane as Anna. The customer name:

```victim
anna.berg
```

and the password:

```victim
midsommar-pole-7
```

The portal lands on the **Overview**: one open invoice, `NV-2021-0192`, Anna's coffee mugs. Now
open the address the widget fetched its rows from:

```victim-link
api/invoices?status=open
```

The raw answer: five open invoices, from customers 2, 3, 4 and 5, each with its `public_id`. The
widget showed one of them because its script threw the other four away. (Without the address, the
browser's developer tools show the same request under Network as the Overview loads.)

**2. From the attacker box.** Sign in as Anna and keep the session cookie:

```attacker-terminal
curl -s -c ~/portal.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/idor-uuid-leak/vulnerable/login -d customer=anna.berg -d secret=midsommar-pole-7
```

`303 -> …/overview`: signed in. Ask the API for the open invoices, as the widget does:

```attacker-terminal
curl -s -b ~/portal.jar 'http://portal:3000/v/idor-uuid-leak/vulnerable/api/invoices?status=open' | python3 -m json.tool | head -n 20
```

`"customer_id": 2` is Erik. Take the UUID of his open invoice:

```attacker-terminal
uuid=$(curl -s -b ~/portal.jar 'http://portal:3000/v/idor-uuid-leak/vulnerable/api/invoices?status=open' | python3 -c 'import json,sys; print(next(r["public_id"] for r in json.load(sys.stdin) if r["customer_id"] == 2))'); echo "$uuid"
```

and open his invoice page with it:

```attacker-terminal
curl -s -b ~/portal.jar http://portal:3000/v/idor-uuid-leak/vulnerable/invoice/$uuid | grep -o 'Billed to [^<]*'
```

"Billed to Erik Lund, Uppsala": the unguessable id, read off the portal's own API.

**3. Naive fix.** Switch to *Naive fix* (press `2`) and sign in as Anna again. The API now filters
on the server, and `api/invoices?status=open` returns Anna's row only. But look at what the widget
asks for: `api/invoices?status=open&customer=3`. The server filters by the customer the **client**
names. Name Erik instead:

```victim-link
api/invoices?status=open&customer=2
```

Erik's open invoice, with its UUID. The same from the attacker box, with a sign-in of its own (each
mode has its own sessions):

```attacker-terminal
curl -s -c ~/portal-naive.jar -o /dev/null -X POST http://portal:3000/v/idor-uuid-leak/naive/login -d customer=anna.berg -d secret=midsommar-pole-7
```

```attacker-terminal
uuid=$(curl -s -b ~/portal-naive.jar 'http://portal:3000/v/idor-uuid-leak/naive/api/invoices?status=open&customer=2' | python3 -c 'import json,sys; print(json.load(sys.stdin)[0]["public_id"])'); curl -s -b ~/portal-naive.jar http://portal:3000/v/idor-uuid-leak/naive/invoice/$uuid | grep -o 'Billed to [^<]*'
```

Erik's name again.

**4. Fixed.** Switch to *Fixed* (press `3`), sign in as Anna and try both addresses:
`api/invoices?status=open&customer=2` returns Anna's own row, whatever the parameter says, and Erik's
invoice page, even with his real UUID, answers "We couldn't find that invoice.", the same page as for
a UUID that doesn't exist. The trace strip shows the listing bound to customer 3, the session's.

## Why

The vulnerable API's query has no owner in it at all:

```ts
const OPEN_SQL = `SELECT ${OPEN_COLUMNS} FROM invoices WHERE status <> 'paid' ORDER BY due, id`;
```

The only thing that keeps Anna's Overview to Anna's invoices is a line in the widget's script, which
runs in her browser:

```ts
const rows = await getJson("api/invoices?status=open");
const mine = rows.filter((r) => r.customer_id === me);
```

Everything the server sends is visible to the client: the network tab, `curl`, a proxy. Filtering in
the browser is presentation, not access control. And the invoice page trusts the UUID the same way
the old page trusted the number: it loads the invoice by `public_id` and never asks whose it is.

The naive fix moved the filter to the server, but kept the client in charge of it:

```ts
list: (d, req, u) => listOpen(d, OPEN_SQL, [Number(req.query["customer"]) || u.id]),
```

`req.query["customer"]` is whatever the request says. The session (`u.id`) is only the fallback
when the parameter is missing. The question "whose invoices are these?" is still answered by the
attacker.

## Fix

The fixed portal takes the customer from the server-side session, on both routes. The listing binds
`u.id` and reads nothing else from the request:

```ts
list: (d, _req, u) => listOpen(d, OPEN_SQL, [u.id]),
```

The invoice page uses `ownInvoice`, which puts the owner into the query (`AND customer_id = $2`), so
another customer's invoice is not found, with the same 404 as a UUID that doesn't exist:

```ts
detail: (d, publicId, u) => ownInvoice(d, { publicId }, u.id),
```

The widget no longer sends a customer at all:

```ts
const mine = await getJson("api/invoices?status=open");
```

**An unguessable id is not access control.** UUIDs leak: in API listings like this one, in links
that are shared or forwarded, in logs, in browser history, in referrer headers. Use them if you like
(they stop enumeration and hide how many invoices you have), but authorise every request on the
server, with the session's identity, on the listing and the detail alike.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Filtering in the browser hides data; it doesn't protect it. Whatever the API returns, the user has.
- Never let the request say whose data it gets (`?customer=`, `userId` in a JSON body): take the
  user from the server-side session.
- Check the owner on the listing and on the detail. A leaked id is enough when the detail doesn't.
- Unguessable ids are defence in depth, not access control.
- Weakness: [CWE-639: Authorization Bypass Through User-Controlled Key](https://cwe.mitre.org/data/definitions/639.html).
- Further reading: the [OWASP Insecure Direct Object Reference Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html).
