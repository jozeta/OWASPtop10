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
guide-1-why: The attacker's link, in the attacker's own browser: the real Nordvik sign-in, and the address ends in `?sid=a7a7a7a7…`, a sid she chose.
guide-2-why: Erik gets the link and signs in on it in his own browser. The portal adopts the sid from the address: `adopted a7a7a7a7… for erik.lund`.
guide-3-why: The attacker opens the address with the sid she chose: Erik's invoices, "Welcome back, erik.lund". She never saw his password.
guide-4-why: Naive accepts only sids the portal issued. Erik follows the same link: `sid a7a7a7a7… refused (not issued here)`, and he gets a new one.
guide-5-why: The chosen sid is worth nothing now: the portal's sign-in page.
guide-6-why: But anyone can get an issued sid: opening the sign-in page is enough. The second link does that, logs the sid and sends Erik on with it. He signs in.
guide-7-why: The attacker reads that sid from her log and replays it: `Welcome back, erik.lund`. A real sid, so Naive took it, and the sign-in kept it.
guide-8-why: Fixed keeps the session in a cookie and ignores any sid in the address. Erik follows the first link and signs in.
guide-9-why: The chosen sid opens nothing: the sign-in page. Erik's own address has no sid to leak.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
source: portal/src/variants/session-id-in-url
guide-3-highlight: Welcome back, erik.lund
summary-vulnerability: The portal carries the session in `?sid=` and adopts any sid a link brings, so an address is a session and an attacker can choose it.
summary-exploit: The attacker's link plants her `sid`; Erik signs in on it, and she opens `invoices?sid=…`: his invoices, no password.
summary-fix: Fixed keeps the session in an HttpOnly cookie (`url: false`) and never reads a sid from the address.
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

**1. Vulnerable.** The Victim pane plays the attacker's own browser. Open the attacker's link in it:
it sends you on to the real Nordvik sign-in, and the address bar shows `?sid=a7a7a7a7…`, the sid the
attacker chose:

```attacker-web
phish/portal-sid
```

She sends Erik the same link. He opens it in his own browser and signs in on the real page:

```victim-bot
erik-follows-attacker-link phish/portal-sid
```

The trace strip shows `adopted a7a7a7a7… for erik.lund (the sid in the address)`: his session is the
sid in the link, and his address bar ends in `?sid=a7a7a7a7…` on every page. The attacker opens the
same address:

```victim-link
invoices?sid=a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7
```

"Welcome back, erik.lund", his invoices. She never saw his password. Any copy of that address does
the same: his history, a proxy log, a link he pastes into a chat.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The developer now accepts only sids the portal
issued: an unknown one is replaced with a new one on the sign-in page. Erik follows the same link:

```victim-bot
erik-follows-attacker-link phish/portal-sid
```

The trace shows `sid a7a7a7a7… refused (not issued here): new sid …`. The attacker's address:

```victim-link
invoices?sid=a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7
```

The sign-in page. But anyone can ask the portal for a sid: opening the sign-in page is enough. The
attacker's second link does exactly that, logs the sid it was given and sends Erik on with it:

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
and lands on `invoices` with nothing in his address. The attacker's address:

```victim-link
invoices?sid=a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7
```

The sign-in page. The second link has nothing to work with either: the portal never hands out a sid.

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
