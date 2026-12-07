---
id: idor-invoice-id
category: A01
vulnerability: Insecure direct object reference
title: Reading someone else's invoice by its number
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 10
cwe: CWE-639
severity: 4
severity_reason: Counting up the invoice number reads every customer's invoices
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-1-why: Anna is an ordinary customer, and the attacker. She signs in with her own account.
guide-2-why: Her own password. My invoices lists her four invoices, each linked by its row number: `invoices/4` and so on.
guide-3-why: Her oldest invoice, by its number in the address: "Billed to Anna Berg, Malmo".
guide-4-why: One number lower: invoice 1 is Erik's. The page loads the invoice by its id and never asks whose it is.
guide-5-why: The attacker box signs in as Anna and keeps her session cookie in `~/vulnerable.jar`, so a loop can ask for every number.
guide-6-why: The ids are consecutive: invoices 1 to 13, one request each, and the line that says who each is billed to. Every customer, from one ordinary login.
guide-7-why: The naive fix checks the owner on the invoice page only. The Print view is a route of its own, without the check: Erik's invoice again.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html
source: portal/src/variants/idor-invoice-id
guide-4-highlight: Billed to Erik Lund, Uppsala
guide-6-highlight: Billed to Nordvik Administration, Gothenburg
summary-vulnerability: `invoices/<id>` loads the invoice by its row id alone: the portal knows who is signed in but never compares that with the invoice's owner.
summary-exploit: Signed in as Anna, `invoices/1` instead of `invoices/4` shows Erik Lund's invoice: his name, his city, what he bought and owes.
summary-fix: One loader for every route puts the owner into the query, `WHERE invoices.id = $1 AND customer_id = $2`, so another's invoice is not found.
---

## What

The Nordvik customer portal lists your invoices under **My invoices**, and each one links to its own
page: `invoices/4`, `invoices/5`, … The number is the invoice's row id in the database. The page
reads that id from the address, loads the invoice and shows it, with a **Print** link to a
printable copy.

What the page never asks is **whose invoice it is**. You have to be signed in, so the portal knows
who you are, but it doesn't compare that with the invoice's owner. Change the number in the address
and you read another customer's invoice: their name, their city, what they bought and what they owe.

This is an **insecure direct object reference** (IDOR): the request names an object directly, and the
server trusts the name. It's the most common access control bug in web apps and APIs, anywhere a
URL, a form field or a JSON body carries an id.

## Demo

**1. Vulnerable.** Sign in to the portal in the Victim pane as Anna, a customer. The customer name:

```victim
anna.berg
```

and the password:

```victim
midsommar-pole-7
```

The portal lands on **My invoices**: Anna has four. Open her oldest one, `NV-2021-0102`:

```victim-link
invoices/4
```

"Billed to Anna Berg, Malmo". Now change the number by one, to an invoice that isn't in her list:

```victim-link
invoices/1
```

The page shows invoice `NV-2021-0101`, "Billed to Erik Lund, Uppsala": another customer's invoice,
read with Anna's session. The trace strip shows the query: it filters on the invoice id and nothing
else.

**2. Every invoice, from the attacker box.** The ids are consecutive, so a loop reads them all. Sign
in as Anna and keep the session cookie:

```attacker-terminal
/opt/tools/portal-login.py idor-invoice-id/vulnerable anna.berg midsommar-pole-7
```

`anna.berg: 303 -> …/invoices`: signed in, the cookie in `~/vulnerable.jar`. Now ask for invoices 1 to
13 and keep the line that says who each one is billed to:

```attacker-terminal
for i in $(seq 13); do curl -s -b ~/vulnerable.jar http://portal:3000/v/idor-invoice-id/vulnerable/invoices/$i | grep -o 'Billed to [^<]*'; done
```

Thirteen lines: every customer's name and city, the staff account's included, from one ordinary
customer login.

**3. Naive fix.** Switch to *Naive fix* (press `2`), sign in as Anna again (each mode has its own
sessions) and open `invoices/1` with the link above. Now the portal says "We couldn't find that
invoice." Someone added the owner check to the invoice page. But the page has a **Print** link, and
the print view is a route of its own:

```victim-link
invoices/1/print
```

Erik's invoice again, ready to print.

**4. Fixed.** Switch to *Fixed* (press `3`), sign in as Anna and try `invoices/1` and
`invoices/1/print`. Both answer "We couldn't find that invoice.", the same page as `invoices/999`,
which doesn't exist. Anna's own `invoices/4` still opens and prints. The trace shows the owner check:
invoice 1 belongs to customer 2, the session is customer 3, refused.

## Why

The vulnerable portal loads the invoice for both routes like this:

```ts
page: (d, id) => loadInvoice(d, { id }),
print: (d, id) => loadInvoice(d, { id }),
```

`id` is the number from the address. `loadInvoice` runs:

```sql
SELECT invoices.id, public_id, number, description, amount_sek, status, issued, due, customer_id, full_name, city, email
  FROM invoices JOIN customers ON customers.id = invoices.customer_id
 WHERE invoices.id = $1
```

The query is parameterised, so there is no injection here. The problem is what it asks: "the
invoice with this id", not "the invoice with this id **that belongs to the signed-in customer**".
There is no `customer_id` in the `WHERE`. The session is checked (you must be signed in) but never
used to decide what you may see. Signing in proves who you are; it says nothing about which rows are
yours.

The naive fix patched the page that someone reported:

```ts
page: (d, id, u) => ownInvoice(d, { id }, u.id),
print: (d, id) => loadInvoice(d, { id }),
```

The print view loads the same object by the same id and was left out. Every route that reads an
object needs the check: the page, the print view, the PDF download, the API behind the page, the
export. An owner check written into one handler covers that handler only.

## Fix

The fixed portal has one loader, and it takes the session's customer:

```ts
const ownedBySession: Load = (d, id, u) => ownInvoice(d, { id }, u.id);
```

Every route uses it:

```ts
page: ownedBySession,
print: ownedBySession,
```

`ownInvoice` puts the owner into the query itself, so the database returns the invoice only when it
is this customer's:

```sql
... WHERE invoices.id = $1 AND customer_id = $2
```

`$2` is the customer id from the server-side session, never from the request. Another customer's
invoice is then simply not found: the portal answers with the same 404 as for an invoice that doesn't
exist, so an attacker can't even tell which ids are in use.

**Guessable ids are not the bug.** Swapping `4` for a random UUID makes the ids hard to guess, but a
UUID leaks: in a link, an email, a log, another API's response (the next lesson). The fix is the
owner check on every read, and it works whatever the ids look like.

Write the check once, where the object is loaded, and make that the only way the routes get one:
a repository function that requires the user, or a query scoped to the user's own records
(`user.invoices.find(id)`). Then a new route can't forget it.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Being signed in is not permission. For every object a request names, check that this user may
  read or change it.
- Put the check in the query (`AND customer_id = $2`, with the id from the session) or in the one
  loader every route uses, not in each handler.
- Cover every route to the object: page, print view, download, API, export. The naive fix missed one.
- Answer "not found" for someone else's object, the same as for a missing one.
- Unguessable ids are defence in depth, not access control.
- Weakness: [CWE-639: Authorization Bypass Through User-Controlled Key](https://cwe.mitre.org/data/definitions/639.html).
- Further reading: the [OWASP Insecure Direct Object Reference Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html).
