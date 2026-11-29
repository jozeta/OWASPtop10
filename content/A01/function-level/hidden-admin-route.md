---
id: missing-function-check
category: A01
vulnerability: Missing function-level access control
title: A customer opening the back office's hidden export
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 50
cwe: CWE-285
severity: 4
severity_reason: A customer downloads the export of every customer's details
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html
source: portal/src/variants/missing-function-check
---

## What

The Nordvik back office has **Export customers**, `admin/customers/export`: every customer's name,
email address, city and open amount, as a table and as a CSV download. Only admins see it in the
menu. That is the only check.

The menu is drawn by `menu.js`, a script the **My invoices** page loads. It lists each entry with
the roles that may see it and leaves out the others **in the browser**. The script itself is served
to anyone who asks for it, the admin entries included. A customer who reads it knows the route, and
the route only asks whether someone is signed in.

This is **missing function-level access control**: the server exposes a function and relies on the
client not to show it. Hiding a link is not a check, and neither is a secret the client has to know.

## Demo

**1. Vulnerable.** Sign in to the portal in the Victim pane as Anna. The customer name:

```victim
anna.berg
```

and the password:

```victim
midsommar-pole-7
```

Her **My invoices** page has no Export customers. From the attacker box, sign in as Anna and keep
the session cookie,

```attacker-terminal
curl -s -c ~/portal.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/missing-function-check/vulnerable/login -d customer=anna.berg -d secret=midsommar-pole-7
```

then read the menu script her page loads and look for admin paths:

```attacker-terminal
curl -s -b ~/portal.jar http://portal:3000/v/missing-function-check/vulnerable/menu.js | grep -o 'admin/[a-z/.?=0-9-]*'
```

`admin/customers/export`: the script lists it with `roles: ["admin"]` and only skips it when the
page says the role is `customer`. Open it as Anna:

```attacker-terminal
curl -s -b ~/portal.jar http://portal:3000/v/missing-function-check/vulnerable/admin/customers/export | grep -o '[a-z.]*@nordvik\.example'
```

Every customer's email address. Open the same page in the Victim pane:

```victim-link
admin/customers/export
```

The **Customer export**, signed in as `anna.berg (customer)`, with **Download CSV** for the whole
list. The trace strip shows the route's only check: "function check: GET /admin/customers/export:
anna.berg (customer) → allowed".

**2. Naive fix.** Switch to *Naive fix* (press `2`); nothing to reset, the export only reads.
Someone has added a secret: the export needs `?key=…`, and only the menu's link has it. Sign in as
Anna again,

```attacker-terminal
curl -s -c ~/portal-naive.jar -o /dev/null -X POST http://portal:3000/v/missing-function-check/naive/login -d customer=anna.berg -d secret=midsommar-pole-7
```

and open the export without the key:

```attacker-terminal
curl -s -b ~/portal-naive.jar -o /dev/null -w '%{http_code}\n' http://portal:3000/v/missing-function-check/naive/admin/customers/export
```

`403`, and the trace shows "anna.berg (customer) → refused". But the menu's link has to carry the
key, and the menu is the same public script:

```attacker-terminal
curl -s -b ~/portal-naive.jar http://portal:3000/v/missing-function-check/naive/menu.js | grep -o 'admin/[a-z/.?=0-9-]*'
```

`admin/customers/export?key=nv-export-2021`. Use it:

```attacker-terminal
curl -s -b ~/portal-naive.jar 'http://portal:3000/v/missing-function-check/naive/admin/customers/export?key=nv-export-2021' | grep -o '[a-z.]*@nordvik\.example'
```

Every email address again. In the Victim pane, Anna gets the export with the key too:

```victim-link
admin/customers/export?key=nv-export-2021
```

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in with a fresh jar:

```attacker-terminal
curl -s -c ~/portal-fixed.jar -o /dev/null -X POST http://portal:3000/v/missing-function-check/fixed/login -d customer=anna.berg -d secret=midsommar-pole-7
```

Open the export without the key, with it, and as a CSV:

```attacker-terminal
curl -s -b ~/portal-fixed.jar -o /dev/null -w '%{http_code}\n' http://portal:3000/v/missing-function-check/fixed/admin/customers/export
```

```attacker-terminal
curl -s -b ~/portal-fixed.jar -o /dev/null -w '%{http_code}\n' 'http://portal:3000/v/missing-function-check/fixed/admin/customers/export?key=nv-export-2021'
```

```attacker-terminal
curl -s -b ~/portal-fixed.jar -o /dev/null -w '%{http_code}\n' http://portal:3000/v/missing-function-check/fixed/admin/customers/export.csv
```

`403` every time: the route checks the role. Anna's `menu.js` no longer names an admin route either,
but that is a nicety, not the fix. As admin (`admin`, `nordvik-admin-demo-only`) the back office
links **Export customers** in every mode, and the export opens.

## Why

The vulnerable export lets anyone with a session through:

```ts
allow: (_req, user) => !!user,
```

The role check lived only in `menu.js`, the code that decides whether to draw the link. That code
runs in the customer's browser, and the customer can read it, skip it, or call the route without it.

The naive fix asks for a key the menu link carries:

```ts
allow: (req, user) => !!user && req.query["key"] === EXPORT_KEY,
```

A key the client has to send is a key the client has. The menu needs it to build its link, so
`menu.js` holds it, and `menu.js` is served to every signed-in customer. The key doesn't say who is
asking; it only says that they have read the script. A secret in a URL also ends up in browser
history, proxy logs and `Referer` headers.

## Fix

The fixed export checks the role on the server, from the server-side session's user:

```ts
allow: (_req, user) => user?.role === "admin",
```

The same check guards the page and the CSV, because both go through it: every function the server
offers needs its own role check, not just the page that links to it. No session, an unknown role and
a customer are all refused (deny by default); without a session, in every mode, the answer is a
`303` to the sign-in page, as on any portal page.

The fixed `menu.js` also leaves out the entries of other roles, so a customer's copy no longer names
the admin routes. That is good hygiene, not access control: client code is public, and the route
has to hold even when someone knows its address.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Check the role on the server for every function, page, API and download alike. A link hidden in
  the menu is not a check.
- Client code is public: anything a script knows (routes, roles, keys) the user knows.
- A shared secret in the URL is not authorization: it doesn't say who is asking, and it leaks.
- Deny by default: no session, an unknown role and a customer are all refused.
- Weakness: [CWE-285: Improper Authorization](https://cwe.mitre.org/data/definitions/285.html).
- Further reading: the [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).
