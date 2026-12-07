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
guide-5-field: customer
guide-6-field: secret
guide-6-submit: default
guide-10-field: customer
guide-11-field: secret
guide-11-submit: default
guide-1-why: Anna is an ordinary customer. She signs in with her own account.
guide-2-why: My invoices: Anna's own page, with no Export customers in the menu. The page loads `menu.js` to draw the menu.
guide-3-why: The menu script, as Anna's browser gets it. It lists `admin/customers/export` with `roles: ["admin"]` and only skips it in the browser, for a customer.
guide-4-why: The route the script named. The server checks only that someone is signed in: every customer's name, email, city and open amount.
guide-5-why: Naive's sessions are their own: Anna signs in again.
guide-6-why: Naive's My invoices, with the same menu script.
guide-7-why: The plain export on Naive: "You don't have access to this page." The naive fix wants a secret `key` in the address.
guide-8-why: The menu's link has to carry the key, and the menu is the same public script: `admin/customers/export?key=nv-export-2021`.
guide-9-why: The export with the key from the script: the whole customer list again. The key says only that the reader has read `menu.js`.
guide-10-why: Fixed's sessions are their own: Anna signs in again.
guide-11-why: Fixed's My invoices.
guide-12-why: The plain export on Fixed: "You don't have access to this page." The route checks the session's role.
guide-13-why: With Naive's key: refused too. Fixed ignores the key; only the role counts.
guide-14-why: The CSV download goes through the same check: refused as well.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html
source: portal/src/variants/missing-function-check
guide-4-highlight: erik.lund@nordvik.example
summary-vulnerability: The Customer export checks only the sign-in; `menu.js` hides its link from customers in the browser, and the script names the route anyway.
summary-exploit: Anna reads `admin/customers/export` in `menu.js` and opens it: every customer's email address, with Download CSV for the whole list.
summary-fix: The export checks the role on the server, `allow: (_req, user) => user?.role === "admin"`, for the page and the CSV alike.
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

Her **My invoices** page has no Export customers. The menu is drawn by a script the page loads; open
it:

```victim-link
menu.js
```

`admin/customers/export`, listed with `roles: ["admin"]`: the script skips it only because the page
says Anna's role is `customer`. Open the route it names:

```victim-link
admin/customers/export
```

The **Customer export**, signed in as `anna.berg (customer)`: every customer's email address, with
**Download CSV** for the whole list. The trace strip shows the route's only check: "function check:
GET /admin/customers/export: anna.berg (customer) → allowed".

**2. Naive fix.** Switch to *Naive fix* (press `2`); nothing to reset, the export only reads. Sign
in as Anna again:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

Open the export:

```victim-link
admin/customers/export
```

"You don't have access to this page.", and the trace shows "anna.berg (customer) → refused".
Someone has added a secret: the export needs `?key=…`, and only the menu's link has it. But the
menu's link has to carry the key, and the menu is the same public script:

```victim-link
menu.js
```

`admin/customers/export?key=nv-export-2021`. Use it:

```victim-link
admin/customers/export?key=nv-export-2021
```

Every email address again.

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in as Anna:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

Open the export without the key, with it, and as a CSV:

```victim-link
admin/customers/export
```

```victim-link
admin/customers/export?key=nv-export-2021
```

```victim-link
admin/customers/export.csv
```

"You don't have access to this page." every time: the route checks the role. Anna's `menu.js` no
longer names an admin route either, but that is a nicety, not the fix. As admin (`admin`,
`nordvik-admin-demo-only`) the back office links **Export customers** in every mode, and the export
opens.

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
