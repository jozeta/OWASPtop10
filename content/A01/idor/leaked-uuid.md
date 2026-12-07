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
guide-5-field: customer
guide-6-field: secret
guide-6-submit: default
guide-10-field: customer
guide-11-field: secret
guide-11-submit: default
guide-1-why: Anna is an ordinary customer. She signs in with her own account.
guide-2-why: The portal lands on the Overview. Its Open invoices widget shows Anna's own two invoices.
guide-3-why: The address the widget fetches its rows from. The API answers with every customer's open invoices, each with its `public_id`: the widget's script threw the others away.
guide-4-why: The `public_id` of Erik's open invoice (customer 2), from that answer. The invoice page loads any invoice by its UUID and never asks whose it is.
guide-5-why: Naive's sessions are their own: Anna signs in again.
guide-6-why: Naive's Overview: the same widget, now asking the server to filter.
guide-7-why: The plain listing on Naive returns Anna's own rows only: the server filters now.
guide-8-why: The widget names the customer in the request (`customer=3`), and the server filters by it. Name Erik instead: his open invoice, with its UUID.
guide-9-why: The same UUID opens Erik's invoice on Naive too: the page still checks no owner.
guide-10-why: Fixed's sessions are their own: Anna signs in again.
guide-11-why: Fixed's Overview.
guide-12-why: The parameter is ignored: Fixed binds the listing to the session's customer, so the answer is Anna's own rows.
guide-13-why: Erik's real UUID: "We couldn't find that invoice.", the same page as for a UUID that doesn't exist. The page checks the owner.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html
source: portal/src/variants/idor-uuid-leak
guide-4-highlight: Billed to Erik Lund, Uppsala
summary-vulnerability: `api/invoices?status=open` returns every customer's open invoices with their `public_id`; only the Overview's script filters them, in the browser.
summary-exploit: Anna opens the API's address, reads Erik's `public_id` off it, and `invoice/<uuid>` shows his invoice: "Billed to Erik Lund, Uppsala".
summary-fix: Both routes take the customer from the session: the listing binds `u.id`, and `ownInvoice` adds `AND customer_id = $2`, so another's invoice is not found.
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

The portal lands on the **Overview**: Anna's open invoices, `NV-2021-0192` and `NV-2021-0205`. Now
open the address the widget fetched its rows from:

```victim-link
api/invoices?status=open
```

The raw answer: every customer's open invoices, from customers 2, 3, 4 and 5, each with its
`public_id`. The widget showed two of them because its script threw the others away. (Without the
address, the browser's developer tools show the same request under Network as the Overview loads.)
`"customer_id":2` is Erik, and his `public_id` is `704288b9-d4e7-4498-b424-dce8bbc8b1b4`. Open his
invoice with it:

```victim-link
invoice/704288b9-d4e7-4498-b424-dce8bbc8b1b4
```

"Billed to Erik Lund, Uppsala": the unguessable id, read off the portal's own API.

**2. Naive fix.** Switch to *Naive fix* (press `2`) and sign in as Anna again:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The plain listing:

```victim-link
api/invoices?status=open
```

Anna's own rows only: the API now filters on the server. But look at what the widget asks for:
`api/invoices?status=open&customer=3`. The server filters by the customer the **client** names. Name
Erik instead:

```victim-link
api/invoices?status=open&customer=2
```

Erik's open invoice, with the same UUID. Open it:

```victim-link
invoice/704288b9-d4e7-4498-b424-dce8bbc8b1b4
```

"Billed to Erik Lund, Uppsala" again.

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in as Anna:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

Ask for Erik's rows:

```victim-link
api/invoices?status=open&customer=2
```

Anna's own rows, whatever the parameter says. Then Erik's invoice, with his real UUID:

```victim-link
invoice/704288b9-d4e7-4498-b424-dce8bbc8b1b4
```

"We couldn't find that invoice.", the same page as for a UUID that doesn't exist. The trace strip
shows the listing bound to customer 3, the session's.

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
