---
id: session-id-in-url
category: A07
vulnerability: Session ID in the URL
title: Erik's session in the address bar
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 80
cwe: CWE-598
severity: 3
severity_reason: A shared link carries one customer's session, and the account with it
guide-2-field: customer
guide-3-field: secret
guide-3-submit: default
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
source: portal/src/variants/session-id-in-url
---

## What

The Nordvik app opens the customer portal in its own in-app browser, and that browser drops cookies.
So the portal carries the session in the address instead: the sign-in page hands out a `sid`, and
every link and form gets `?sid=…`. Whoever has the address has the session.

That is two problems in one. The address is the least private thing a browser has: it sits in the
history, in proxy and server logs, in bookmarks, in every screenshot, and in every link the customer
copies into a chat ("look at this invoice"). And a sid that a link can bring is a sid an attacker can
choose: she sends Erik a link with her own `sid`, he signs in on it, and she opens his invoices with
the same value. That second half is **session fixation** again, this time with no cookie to toss.

## Demo

**1. Vulnerable.** The attacker's link. Open it in the Victim pane: it sends you on to the real
Nordvik sign-in, and the address bar shows `?sid=a7a7a7a7…`, the sid the attacker chose:

```attacker-web
phish/portal-sid
```

Play Erik and sign in. His username:

```victim
erik.lund
```

and his password:

```victim
lingonberry-2021
```

"Welcome back, erik.lund", and the address still ends in `?sid=a7a7a7a7…`. The trace strip shows
`adopted a7a7a7a7… for erik.lund (the sid in the address)`. Or reset the portal and let Erik do it
himself: the victim bot follows the same link and signs in.

```victim-bot
erik-follows-attacker-link phish/portal-sid
```

The attacker never saw his password. From the attacker box, the sid she chose is all she needs:

```attacker-terminal
curl -s "http://portal:3000/v/session-id-in-url/vulnerable/invoices?sid=a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7" | grep -o 'Welcome back, [^<]*'
```

`Welcome back, erik.lund`: she is in Erik's session.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The developer now accepts only sids the portal
issued: an unknown one is replaced with a new one on the sign-in page. Have Erik follow the same link:

```victim-bot
erik-follows-attacker-link phish/portal-sid
```

The trace shows `sid a7a7a7a7… refused (not issued here): new sid …`, and the replay prints nothing
(the portal answers with a redirect to its sign-in):

```attacker-terminal
curl -s "http://portal:3000/v/session-id-in-url/naive/invoices?sid=a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7" | grep -o 'Welcome back, [^<]*'
```

But anyone can ask the portal for a sid: opening the sign-in page is enough. The attacker's second
link does exactly that, logs the sid it was given and sends Erik on with it:

```attacker-web
phish/portal-sid-issued
```

Open it in the Victim pane and sign in as Erik with the two fences above, or have Erik follow it:

```victim-bot
erik-follows-attacker-link phish/portal-sid-issued
```

The attacker reads the sid from her log and replays it:

```attacker-terminal
sid=$(grep -o 'fixation: sid=[0-9a-f]*' ~/collector.log | tail -1 | cut -d= -f2); curl -s "http://portal:3000/v/session-id-in-url/naive/invoices?sid=$sid" | grep -o 'Welcome back, [^<]*'
```

`Welcome back, erik.lund` again. And even without a planted link, the sid is in Erik's address bar
for anyone who sees his screen or the links he shares.

**3. Fixed.** Switch to *Fixed* (press `3`). Erik follows the first link:

```victim-bot
erik-follows-attacker-link phish/portal-sid
```

The link still says `?sid=a7a7…`, but the portal ignores it. Erik signs in, gets a session cookie,
and lands on `invoices` with nothing in his address. The attacker's replay:

```attacker-terminal
curl -s "http://portal:3000/v/session-id-in-url/fixed/invoices?sid=a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7" | grep -o 'Welcome back, [^<]*'
```

Nothing. And the second link has nothing to work with: the portal never hands out a sid, so the
attacker's page answers 502 and the bot run fails before Erik types anything:

```victim-bot
erik-follows-attacker-link phish/portal-sid-issued
```

```attacker-terminal
sid=$(grep -o 'fixation: sid=[0-9a-f]*' ~/collector.log | tail -1 | cut -d= -f2); curl -s "http://portal:3000/v/session-id-in-url/fixed/invoices?sid=$sid" | grep -o 'Welcome back, [^<]*'
```

Nothing either.

## Why

`vulnerable.ts` takes any sid a link brings:

```ts
accept: () => true,
```

- A sid the portal never issued is fine with it, so the attacker can make one up, put it in a link
  and wait.

And the sign-in signs the customer in on the sid from the address:

```ts
kit.start(user, { token: sid });
```

- The token before the sign-in is the token after it. Whoever knew it before (because they chose it,
  or saw it) is signed in now.

The naive fix asks only whether the portal issued the sid:

```ts
accept: (sid, s) => s.issued(sid),
```

- Made-up sids are gone, but the attacker gets a real one by opening the sign-in page, and the
  sign-in still keeps it. The session also still lives in the address.

What about the `Referer` header, the classic leak of a URL token? When Erik follows a link from the
portal to another site, the browser tells that site where he came from. Since browsers made
`strict-origin-when-cross-origin` the default `Referrer-Policy`, a request to another origin carries
only the origin (`http://127.0.0.1:8082/`), not the path and query, so the sid stays home. It leaks
again as soon as a page sets a looser policy (`unsafe-url`, or `no-referrer-when-downgrade`), and
history, logs, screenshots and copy-pasted links don't care about the policy at all.

## Fix

`fixed.ts` keeps the session in the portal's cookie and never reads a sid from the URL:

```ts
url: false,
signIn: passwordSignIn,
```

- `url: false` makes the session the HttpOnly, SameSite=Lax cookie: not in the address, not readable
  by scripts, and not sent with other sites' POST forms or embedded requests (a top-level link from
  another site still carries it, which is why the token itself never goes in a URL). No link carries
  it, and a `sid` in a link is ignored: it signs nobody in and starts no session.
- `passwordSignIn` starts the session with a new random token at the sign-in, whatever the browser
  brought. A token known before the sign-in is worth nothing after it.
- **No session tokens in URLs.** Not in the path, not in the query, not in a fragment that a script
  copies into a request. If a client really can't keep cookies, use a short-lived bearer token in an
  `Authorization` header, never in the address.
- **A new token at every change of privilege**, and only accept tokens the server issued (the naive
  fix, which is worth keeping, but not enough on its own).

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A session id in the URL ends up in history, logs, screenshots and shared links, and an attacker can
  plant one with a link.
- Accepting only issued ids is a naive fix: the attacker asks the server for one first.
- Keep the session in an HttpOnly cookie, and give it a new token at the sign-in.
- Weakness: [CWE-598: Use of GET Request Method With Sensitive Query Strings](https://cwe.mitre.org/data/definitions/598.html),
  with [CWE-384: Session Fixation](https://cwe.mitre.org/data/definitions/384.html) for the planted id.
- Further reading: the [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html),
  "Session ID Exchange Mechanism", and MDN's [Referrer-Policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Referrer-Policy).
