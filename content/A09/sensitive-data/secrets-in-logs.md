---
id: secrets-in-logs
category: A09
vulnerability: Sensitive data in logs
title: Passwords and reset tokens in the request log
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 20
cwe: CWE-532
severity: 4
severity_reason: Anyone who reads the logs signs in as any customer who signed in
reset-before: true
guide-1-why: The victim bot plays Erik. He opens the portal's sign-in page, types his customer name and password, and lands on his invoices: an ordinary sign-in, nothing an attacker did.
guide-2-why: The portal's operators read Nordvik Ops · Logs. The request logger wrote the sign-in's whole form body, so Erik's password sits in the log in plain text.
guide-3-why: The attacker never touched Erik's browser: anyone who can read the log copies the password and signs in as Erik. `portal-login.py` posts the sign-in form and prints where the portal sent it.
guide-4-why: The same sign-in in the naive fix. The team now masks the body fields called `password` and `secret` before the line is written.
guide-5-why: The sign-in line now says `secret=***`. The password is gone from the log, so the obvious leak is closed.
guide-6-why: Erik forgot his password: the bot asks for a reset link, opens the mail in his Fjordpost mailbox and clicks the link. He stops on the page that asks for a new password, so the link stays valid.
guide-7-why: The link carries its token in the URL, and the naive fix writes the URL as it came: `GET /reset/choose?token=…`. Whoever reads this line can open the link and choose Erik's new password.
guide-8-why: Fixed writes an allowlist: the method, the route without its query, the status and the customer. The sign-in again.
guide-9-why: The reset link again, opened from a fresh mail in Erik's mailbox.
guide-10-why: The sign-in, the reset request and the link are all there, each with its customer, and no line holds a password or a token.
guide-2-highlight: secret=lingonberry-2021
guide-3-highlight: erik.lund: 303
summary-vulnerability: The request logger writes every request's full URL and form body, so passwords and reset tokens land in a log many people can read.
summary-exploit: Erik signs in, Nordvik Ops · Logs shows `secret=lingonberry-2021`, and the attacker signs in as Erik with it.
summary-fix: Fixed logs an allowlist: method, route without the query, status and customer name. A secret never reaches the log.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html
source: portal/src/variants/secrets-in-logs
---

## What

A log is written to be read: by the operators on call, by support, by the people who build the portal, by the log
platform's other tenants, by the backup. Whatever the application writes into it, all of them can see. Nordvik's
customer portal logs every request in **Nordvik Ops · Logs** (`ops/logs` under the portal), an internal tool anyone on
the office network can open, with no sign-in of its own.

This lesson's portal is the ordinary one: Erik signs in, and when he forgets his password he asks for a reset link by
mail. Nothing here is an injection or a weak check, and every mode signs Erik in the same way. What changes is what the
request logger writes about each request. A password in a log is a password given to everyone who reads the log.

The victim bot plays Erik; the attacker is anyone who can read the log, here working from the attacker's box
(`10.68.0.20`). Lines stay until a Reset, and a mode sends at most three live reset links in 15 minutes: reset before
presenting this again.

## Demo

**1. Vulnerable.** Erik signs in to the portal, as he does every month:

```victim-bot
erik-follows-portal-link login?next=invoices
```

He lands on his invoices. Now the operators' view of the portal's log:

```victim-link
ops/logs
```

Three lines: the sign-in page, the sign-in, his invoices. The sign-in reads `POST /login 303
next=invoices&customer=erik.lund&secret=lingonberry-2021`: the logger wrote the whole form body, Erik's password
included. Anyone who can open this page can now sign in as Erik:

```attacker-terminal
/opt/tools/portal-login.py secrets-in-logs/vulnerable erik.lund lingonberry-2021
```

`erik.lund: 303 -> /v/secrets-in-logs/vulnerable/invoices`: the portal took the password and sent the attacker to
Erik's invoices. The same holds for every customer who signed in since the log began.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The team masks the form fields called `password` and `secret`
before the line is written. Erik signs in:

```victim-bot
erik-follows-portal-link login?next=invoices
```

```victim-link
ops/logs
```

The sign-in now reads `POST /login 303 next=invoices&customer=erik.lund&secret=***`. Then Erik forgets his password,
asks for a reset link and opens the mail:

```victim-bot
erik-opens-reset-link
```

He stops on "Choose a new password" and will finish later. The log:

```victim-link
ops/logs
```

The newest line is `GET /reset/choose?token=… 200`, with the whole 64-digit token. The mask looked at the form body; the
token travels in the URL's query. The link stays valid for 15 minutes, and whoever opens it from the log chooses
Erik's next password.

**3. Fixed.** Switch to *Fixed* (press `3`). The sign-in and the reset link again:

```victim-bot
erik-follows-portal-link login?next=invoices
```

```victim-bot
erik-opens-reset-link
```

```victim-link
ops/logs
```

`POST /login 303 customer=erik.lund`, `POST /reset 200 customer=erik.lund`, `GET /reset/choose 200 customer=-`: who
did what, and how it went. No line holds a password or a token, and Erik's own link still works.

## Why

The lesson's plumbing logs each request once its answer has gone, and hands the mode what it saw: the method, the URL
after the mode's base, the path, the status, the form body and the customer. `vulnerable.ts` writes the URL and the body
as they came:

```ts
export const requestLine: RequestLine = (r) => `${r.method} ${r.url} ${r.status} ${new URLSearchParams(r.body)}`.trimEnd();
```

- The body of a sign-in is a customer name and a password; the body of "choose a new password" is a token and a
  password. Writing the body writes them.
- A log outlives the request, is copied to other systems and is read by many more people than the database's
  password column, which at least holds a bcrypt hash.

The naive fix masks the fields it knows are secret:

```ts
for (const name of MASKED) if (body.has(name)) body.set(name, "***");
return `${r.method} ${r.url} ${r.status} ${body}`.trimEnd();
```

- A blocklist of field names misses what it doesn't name: the reset link's `token` is in the URL, and a field called
  `pin`, `iban` or `apiKey` added next year is in the body.
- The URL's query is as sensitive as a body: links mailed to customers carry tokens, and a browser puts form fields in
  the query on every `GET`.

## Fix

`fixed.ts` decides what goes in, instead of what stays out:

```ts
export const requestLine: RequestLine = (r) => `${r.method} ${word(r.path, 200)} ${r.status} customer=${r.customer === undefined ? "-" : word(r.customer, 64)}`;
```

- **An allowlist of fields.** The method, the route without its query (`r.path`, not `r.url`), the status and the
  customer. No body field and no query is ever written, so a new secret field can't leak by being forgotten.
- **Enough to investigate.** Who (`customer=erik.lund`, from the session, else the name the form named), what
  (`POST /login`) and how it went (`303`). A failed sign-in is still a line with its customer.
- **A value the client chooses is one word.** The path and a typed customer name are written bare only when they are
  plain; anything with a space, a quote or `=` is JSON-quoted and cut, so `x 303 customer=admin` can't pass for
  another field or another customer.
- Logging is not where secrets should be handled at all: tokens belong in a form body or a header rather than a URL,
  and a log pipeline can scrub known secret shapes as a second line. The first line is not writing them.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Decide what a log line holds (an allowlist), never what it leaves out: a password, a session id or a token in a log
  is shared with everyone who reads it.
- URLs are data too: query strings carry tokens and form fields.
- A useful line still answers who, what, when and with what result.
- Weakness: [CWE-532: Insertion of Sensitive Information into Log File](https://cwe.mitre.org/data/definitions/532.html).
- Further reading: the [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)
  ("Data to exclude").
