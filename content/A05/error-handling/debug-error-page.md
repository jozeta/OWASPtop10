---
id: verbose-errors
category: A05
vulnerability: Verbose errors
title: The error page hands out the database password
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 20
cwe: CWE-209
severity: 4
severity_reason: The error page hands out a database password that reads every customer's open invoices
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-5-field: customer
guide-6-field: secret
guide-6-submit: default
guide-11-field: customer
guide-12-field: secret
guide-12-submit: default
guide-1-why: Any customer account will do. The attacker signs in as an ordinary customer, here Anna Berg.
guide-2-why: Her password. The portal opens her invoices, and its header has Search.
guide-3-why: The invoice search, with a From date the database can't read. The portal answers with its development error page: the error, the SQL, the stack, and under Settings the reporting database's URL, password included.
guide-4-why: That URL, pasted into `psql` on the attacker box. The reporting database answers: every customer's name, email address and open invoices, not only Anna's.
guide-5-why: The naive fix switched the error page to production. Sign in again in this mode:
guide-6-why: The same password. Each mode has its own sessions.
guide-7-why: The same bad date: "Something went wrong", with a reference. No settings on the page any more.
guide-8-why: A date that works: the results, and under them a "Download as JSON" link to `api/invoices/search`, the API behind the page.
guide-9-why: The bad date sent to the API. Its error handler was never switched: the JSON has the error, the stack and the settings, the reporting database's URL among them.
guide-10-why: The same URL, the same `psql`: every customer's open invoices again.
guide-11-why: Fixed answers every error generically. Sign in once more:
guide-12-why: And the password.
guide-13-why: The bad date on the page: "Something went wrong" and a reference, nothing about the error.
guide-14-why: The API too: only an error and a reference. The details are in the server's log, under that reference.
summary-vulnerability: The error page is the debug page: it prints the query, the stack and `REPORTS_DATABASE_URL` with its password.
summary-exploit: A bad date shows the database URL, and `psql` with it lists every customer's open invoices.
summary-fix: Every error, page or API, answers one generic message and a reference; details go to the log.
guide-3-highlight: invalid input syntax for type date
guide-4-highlight: NV-2021-0187
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Error_Handling_Cheat_Sheet.html
source: portal/src/variants/verbose-errors
---

## What

The customer portal has an invoice search: your invoices from a date on, as a page and as JSON. A date the
database can't read makes Postgres throw an error. The portal was deployed with its **development error
page** still on, like Django's `DEBUG = True` or Laravel's `APP_DEBUG=true`. When something fails, it prints
the error, the SQL, the stack, the request and the app's settings. Those settings include the URL of the
reporting database, with its password.

A message meant for the developer has gone to whoever caused the error. This is **verbose error
messages**: an error page that hands out the app's internals. Here those internals are a password that reads
every customer's invoices.

Here the Victim pane is the attacker's own browser, signed in as an ordinary customer (Anna Berg).

## Demo

**1. Vulnerable.** Sign in as Anna. The customer name:

```victim
anna.berg
```

and her password:

```victim
midsommar-pole-7
```

Her invoices open, and the header has **Search**. Search from a date the database can't read:

```victim-link
invoices/search?from=last-week
```

**DatabaseError at /invoices/search**, `invalid input syntax for type date: "last-week"`, then the query, the
stack and, under **Settings**, `REPORTS_DATABASE_URL`, with the account, its password and the database's
host. The trace strip shows `error page: detailed, settings shown`. The attacker box is on the same network as
the database, so the URL works as it is:

```attacker-terminal
psql 'postgresql://portal_reports:DEMO-REPORTS-DB-PASSWORD-NOT-REAL@postgres/nordvik' -c "SELECT c.full_name, c.email, i.number, i.amount_sek FROM customers c JOIN invoices i ON i.customer_id = c.id WHERE i.status <> 'paid' ORDER BY c.id"
```

Every customer's open invoices, with names and email addresses: Erik's `NV-2021-0187`, Sofia's overdue
blanket, Lars's two. Anna's own sign-in could only ever show her own.

**2. Naive fix.** Switch to *Naive fix* (press `2`) and sign in again:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The same bad date:

```victim-link
invoices/search?from=last-week
```

"Something went wrong", with a reference, and the trace shows `error: reference …, details in the server
log`. The page was switched to production. Search from a date that works:

```victim-link
invoices/search?from=2021-10-01
```

Anna's invoices since October, and under them **Download as JSON**, a link to the API behind the page. Send it
the bad date:

```victim-link
api/invoices/search?from=last-week
```

The API's error handler was never switched: the JSON has the error, the query, the stack and `settings`, with
`REPORTS_DATABASE_URL` in it. The same URL, the same query:

```attacker-terminal
psql 'postgresql://portal_reports:DEMO-REPORTS-DB-PASSWORD-NOT-REAL@postgres/nordvik' -c "SELECT c.full_name, c.email, i.number, i.amount_sek FROM customers c JOIN invoices i ON i.customer_id = c.id WHERE i.status <> 'paid' ORDER BY c.id"
```

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The bad date on the page:

```victim-link
invoices/search?from=last-week
```

and on the API:

```victim-link
api/invoices/search?from=last-week
```

Both answer "Something went wrong" and a reference, nothing else: no query, no stack, no settings. The
details went to the server's log under that reference, where the people who run the portal can find them.
A date that works still lists Anna's invoices.

## Why

`vulnerable.ts` answers both the page and the API with the development error page:

```ts
page: "detailed",
api: "detailed",
```

- A debug page is built for the developer at their own machine: it shows everything that might explain the
  error, the configuration included. In production its reader is whoever caused the error, and causing one
  takes a single bad date.
- The settings are where the secrets are. A database URL carries its password, and here the database is
  reachable from where the users are.
- Even without the settings, a stack and a query tell an attacker the framework, the file paths, the table
  and column names: a map for the next attack.

The naive fix switched the page and forgot the API:

```ts
api: "detailed",
```

- An app has more than one error handler: the HTML pages', the JSON API's, a framework's default, a proxy's.
  The API's here was copied from a tutorial, where printing everything is a convenience.
- The API is not hidden: the results page's own "Download as JSON" link gives its address away.

## Fix

`fixed.ts` answers every error, on the page and on the API, with one generic message and a reference:

```ts
page: "generic",
api: "generic",
```

- **Generic to the user, detailed to the log.** "Something went wrong", a reference, and a way back. The
  error, the request and the stack go to the server's log under the same reference, so support can find
  them when a customer quotes it.
- **One error handler for everything.** Every route, page or API, ends in the same production handler, so
  no corner of the app keeps the tutorial's.
- **No debug mode in production.** Check it in the deployment, not only in the code: `NODE_ENV`, `DEBUG`,
  `APP_DEBUG`, and the framework's own switches.
- **Secrets out of reach, too.** A database's password should not be in a page's settings at all (a secrets
  manager), and the database should not be reachable from where the users are. Each of these limits the
  damage when one of the others fails.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A development error page in production gives away the error, the query, the stack and the settings, often
  with passwords in them.
- Switch every error handler, the API's and the framework's default too, not only the HTML pages'.
- Show users a generic message and a reference; log the details under that reference.
- Keep secrets out of the app's visible configuration, and databases off the users' network.
- Weakness: [CWE-209: Generation of Error Message Containing Sensitive Information](https://cwe.mitre.org/data/definitions/209.html).
- Further reading: the [OWASP Error Handling Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Error_Handling_Cheat_Sheet.html).
