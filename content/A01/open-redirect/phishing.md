---
id: open-redirect
category: A01
vulnerability: Open redirect
title: A sign-in link that sends you to a phishing page
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 130
cwe: CWE-601
severity: 2
severity_reason: Sends a victim from the real portal to a phishing page; needs the victim to sign in again
guide-2-field: customer
guide-3-field: secret
guide-3-submit: default
guide-4-field: customer
guide-5-field: secret
guide-5-submit: default
guide-11-field: customer
guide-12-field: secret
guide-12-submit: default
guide-13-field: customer
guide-14-field: secret
guide-14-submit: default
guide-1-why: The link in the attacker's email. It really is the portal's own sign-in page; only `next`, where the portal sends Erik after he signs in, is the attacker's page.
guide-2-why: Erik checks the address, sees the real portal and signs in.
guide-3-why: His password. The portal redirects to whatever `next` says: the attacker's look-alike, which says his session timed out. Look at the address bar.
guide-4-why: Erik has just signed in, so asking again looks like a hiccup. He types his name into the look-alike's form.
guide-5-why: And his password. The look-alike posts it to the attacker's server and sends him on to his real invoices, still signed in from the first time.
guide-6-why: The victim bot does the same in its own headless Chromium: it opens the link, signs in, and signs in again when the look-alike asks.
guide-7-why: The attacker's collector logged what the look-alike received: Erik's name and password.
guide-8-why: The attacker signs in as Erik on the real portal with the captured password: a 303 to his invoices.
guide-9-why: The same email link on Naive. The naive fix allows only a `next` that starts with `/` and not `//`; after the sign-in Erik lands on his own invoices.
guide-10-why: The second link: `next=/%5C…`, a backslash. It starts with `/`, not `//`, so the check lets it through.
guide-11-why: Erik signs in on the real portal again.
guide-12-why: His password. The browser reads the redirect's `/\` as `//`: another host, the look-alike again. Look at the address bar.
guide-13-why: He signs in on the look-alike, as before.
guide-14-why: And his password: it goes to the attacker's server, and he lands on his real invoices.
guide-15-why: The collector has his password again, from Naive's look-alike.
guide-16-why: The email link on Fixed: Erik lands on his own invoices.
guide-17-why: The backslash on Fixed: his invoices again. Fixed allows only a short path of letters, digits, `/` and `-`.
guide-18-why: The collector has nothing for this mode: no output.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Unvalidated_Redirects_and_Forwards_Cheat_Sheet.html
source: portal/src/variants/open-redirect
guide-3-highlight: Your session timed out for security reasons.
guide-8-highlight: erik.lund: 303 -> /v/open-redirect/vulnerable/invoices
summary-vulnerability: The sign-in sends the customer on to whatever URL `next` names, another site's included.
summary-exploit: Erik signs in on the real portal and lands on the attacker's look-alike, which asks him again: the collector logs his name and password.
summary-fix: Fixed accepts only a short portal path (lowercase letters, digits, `/` and `-`) that still resolves under the mode's base; anything else lands on his invoices.
---

## What

The Nordvik portal's sign-in takes a `next` parameter: `login?next=invoices`. A link to a page that
needs a session goes to the sign-in first, and `next` brings the customer back to that page once he
is signed in. The login page keeps `next` in a hidden field, and the sign-in redirects to it.

If `next` may be any URL, the portal will send a freshly signed-in customer to any site. That is an
**open redirect**. On its own it changes nothing on the portal, but it lends the portal's name to the
attacker's link. The link in her email really is `127.0.0.1:8082`, the portal's real sign-in. Erik
checks the address, signs in on the real page, and is then sent to her look-alike, which says his
session timed out. He has just signed in, so asking again looks like a hiccup, and he types his
password a second time, into her form. Her page then sends him back to his real invoices.

The look-alike is on the attacker's collector, `127.0.0.1:8091/phish/portal/<mode>`. It hotlinks the
portal's own stylesheet, so it looks exactly like the portal. Only the address differs.

## Demo

**1. Vulnerable.** Erik is the victim here. The attacker's email links to the portal's sign-in with
her page as `next`. Open it in the Victim pane, as if Erik clicked the link:

```victim-link
login?next=http://{{collector}}/phish/portal/vulnerable
```

It is the portal's real sign-in. Sign in as Erik. The customer name:

```victim
erik.lund
```

and the password:

```victim
lingonberry-2021
```

The trace strip shows `redirect to: http://127.0.0.1:8091/phish/portal/vulnerable`. The page now
says "Your session timed out for security reasons. Please sign in again." It looks the same as
before, but look at the Victim address bar: `127.0.0.1:8091/phish/portal/vulnerable`, the attacker's
page. Sign in again, as Erik does:

```victim
erik.lund
```

```victim
lingonberry-2021
```

Her form posts to her own server, which sends Erik on to his real invoices, still signed in from the
first time. He suspects nothing. The victim bot does the same in its own headless Chromium: it opens
the link, signs in, and signs in again when it is asked to. Press **Run**:

```victim-bot
erik-follows-portal-link login?next=http://{{collector}}/phish/portal/vulnerable
```

On the attacker box, the collector logged what the look-alike received:

```attacker-terminal
grep 'POST /phish' ~/collector.log | tail -1
```

`POST /phish/portal/vulnerable customer=erik.lund&secret=lingonberry-2021`. The attacker signs in as
Erik on the real portal:

```attacker-terminal
/opt/tools/portal-login.py open-redirect/vulnerable erik.lund lingonberry-2021 --jar ~/erik-vulnerable.jar
```

`erik.lund: 303 -> /v/open-redirect/vulnerable/invoices`: his account, with his password.

**2. Naive fix.** Switch to *Naive fix* (press `2`). Nothing in the portal's data changed, so there
is nothing to reset. Someone has added a check: `next` must be a path on the portal, so it must start
with `/`, and not with `//`, which would be another host. The same email link, for this mode:

```victim-link
login?next=http://{{collector}}/phish/portal/naive
```

Sign Erik in. The trace strip shows `redirect to: invoices`: an absolute URL is not a path, so he
lands on his own invoices. Now the attacker's second link. Its `next` is `/%5C` followed by her host;
`%5C` is a backslash, which the server decodes to `/\127.0.0.1:8091/phish/portal/naive`:

```victim-link
login?next=/%5C{{collector}}/phish/portal/naive
```

Sign Erik in again:

```victim
erik.lund
```

```victim
lingonberry-2021
```

`redirect to: /\127.0.0.1:8091/phish/portal/naive`: it starts with `/`, and the second character is a
backslash, not a slash. But the browser reads a backslash in an `http:` URL as a slash, so the
Location `/\127.0.0.1:8091/…` is `//127.0.0.1:8091/…` to it: another host. The address bar shows
`127.0.0.1:8091/phish/portal/naive`, the look-alike again. Erik signs in on it:

```victim
erik.lund
```

```victim
lingonberry-2021
```

and the collector has his password again:

```attacker-terminal
grep 'POST /phish/portal/naive' ~/collector.log | tail -1
```

`POST /phish/portal/naive customer=erik.lund&secret=lingonberry-2021`.

**3. Fixed.** Switch to *Fixed* (press `3`). Open the plain link, for this mode:

```victim-link
login?next=http://{{collector}}/phish/portal/fixed
```

Sign Erik in: `redirect to: invoices`, his own invoices. Now the backslash:

```victim-link
login?next=/%5C{{collector}}/phish/portal/fixed
```

Sign him in: his invoices again, and he stays on the portal. The collector has nothing for this mode:

```attacker-terminal
grep 'POST /phish/portal/fixed' ~/collector.log
```

No output. `login?next=invoices` still works in every mode: it is a path of the portal's own.

## Why

The sign-in's redirect is whatever the mode's check returns. The vulnerable mode's check returns the
field as it came:

```ts
redirectRouter(deps, (raw) => raw || undefined);
```

`raw` is the hidden field's value, which came from the link's `?next=`, which the attacker wrote. The
portal answers the sign-in with `303 Location: http://127.0.0.1:8091/phish/portal/vulnerable`, and
the browser follows it. Nothing ties the redirect to the portal.

The naive fix checks the string:

```ts
redirectRouter(deps, (raw) => (raw.startsWith("/") && !raw.startsWith("//") ? raw : undefined));
```

It decides on the characters, but the browser decides on the parsed URL, and the two disagree. The
WHATWG URL parser, which every browser uses, treats `\` as `/` in `http:` and `https:` URLs, so
`/\host` is a scheme-relative URL to `host`. A string check of a URL is always one parser quirk
behind.

## Fix

The fixed mode allows only a short relative path of the portal's own, and checks where it leads after
the same parse the browser does:

```ts
const PORTAL_PATH = /^[a-z][a-z0-9/-]{0,63}$/;
PORTAL_PATH.test(raw) && new URL(raw, `http://x${base}/`).pathname.startsWith(`${base}/`) ? raw : undefined,
```

- **An allowlist of characters.** Lowercase letters, digits, `/` and `-`, starting with a letter. That
  leaves no room for a scheme (`http:`, `javascript:`, `data:`), for `//` or `/\` at the start, for
  dots (`../`), percent-encoding (`%2F`, `%5C`) or control characters (a tab, a newline, a null).
- **The parsed result.** `new URL` resolves the path the way the browser resolves the Location
  against the sign-in page. The result must still be under the mode's base. With the allowlist this
  can't fail, and that is the point: if someone widens the allowlist later, the second check still
  holds.
- **A safe default.** Anything else lands on the customer's invoices, and the sign-in still works.

Better still, don't take a URL at all. Take a code for a destination (`next=invoice-187`) and map it
to a path on the server, or keep the page to return to in the session before the sign-in. Then there
is nothing for an attacker to write.

The diff below is the real change between the vulnerable and the fixed mode.

## Recap

- A redirect target from the request is attacker input. An open redirect lends your domain to a
  phishing link: the user checks the address, and it is yours.
- Allow only relative paths of your own app, or map a code to a destination. Never take a URL.
- Don't check a URL as a string. Browsers read `\` as `/`, drop tabs and newlines, and something may
  decode `%2F` again. Check the result of the same parse the browser does, under your own base.
- A page that asks for the password right after a sign-in is a warning sign: look at the address.
- Weakness: [CWE-601: URL Redirection to Untrusted Site ('Open Redirect')](https://cwe.mitre.org/data/definitions/601.html).
- Further reading: the [OWASP Unvalidated Redirects and Forwards Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Unvalidated_Redirects_and_Forwards_Cheat_Sheet.html).
