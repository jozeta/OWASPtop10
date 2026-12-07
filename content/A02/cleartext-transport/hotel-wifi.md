---
id: cleartext-login
category: A02
vulnerability: Cleartext transport
title: Erik signs in from the hotel Wi-Fi
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 10
cwe: CWE-319
severity: 3
severity_reason: Reads one customer's password and session from the Wi-Fi they share
summary-vulnerability: The portal's sign-in and session cookie travel over plain HTTP: `formAction` is `http`, nothing redirects to HTTPS, and the cookie has no `Secure` flag.
summary-exploit: Erik signs in over the hotel Wi-Fi; the attacker reads `customer=erik.lund&secret=…` from the capture and signs in as him.
summary-fix: The portal serves HTTPS only: it redirects, sends HSTS and marks the session cookie `Secure`, so the capture holds only ciphertext.
guide-2-highlight: customer=erik.lund&secret=lingonberry-2021
guide-4-highlight: Welcome back, Erik
guide-3-field: customer
guide-4-field: secret
guide-4-submit: default
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Transport_Layer_Security_Cheat_Sheet.html
source: portal/src/variants/cleartext-login
---

## What

Everything a browser sends crosses someone else's network first: the café's, the hotel's, the
office's. Over plain HTTP each request is readable text, so whoever carries it reads it: the password
in the sign-in, and then the **session cookie** that comes with every request after it. The cookie
is as good as the password for as long as the session lives.

Erik works from the Fjällstuga hotel, and the hotel's Wi-Fi is the attacker's. Erik's browser uses it
as its proxy, so every request he makes to `portal.nordvik.example` goes through the attacker's
process, which writes it to `/tmp/wifi/capture.log`. A real evil-twin hotspot routes the packets
instead of proxying them, and `tcpdump` on it would show the same bytes; here the attacker's shell
has no raw-socket right, so the proxy is the way it sees them. Erik's browser trusts the lab's own
certificate authority, as a company laptop would: HTTPS to the portal is fully valid.

The portal can be reached over HTTP and over HTTPS. What a developer decides is the **transport
policy**: where the sign-in form posts, whether plain HTTP is turned away, whether the browser is told
to stay on HTTPS (HSTS), and whether the session cookie may travel over HTTP.

## Demo

The Victim pane is the attacker's own browser here. Each part starts by emptying the capture, so
it shows only that part's run.

**1. Vulnerable.** Everything is plain HTTP. Erik signs in to the portal from the hotel:

```victim-bot
erik-signs-in-on-wifi
```

The attacker reads the capture: Erik's whole sign-in request, `POST` and body. The portal's form
fields are called `customer` and `secret`, so password managers keep away from them:

```attacker-terminal
grep -a -B13 'secret=' /tmp/wifi/capture.log
```

His username and password, in the clear. The attacker signs in with them in its own browser, the
Victim pane. The username:

```victim
erik.lund
```

and the password:

```victim
lingonberry-2021
```

Erik's own Overview: "Welcome back, Erik", his invoices. The trace strip had already shown
`sign-in over plain HTTP from 10.68.0.20` when Erik signed in: the hotel's Wi-Fi was the peer.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The developer moves the password to HTTPS:
the sign-in form posts to `https://portal.nordvik.example`. The attacker empties the capture, and
Erik signs in again:

```attacker-terminal
: > /tmp/wifi/capture.log
```

```victim-bot
erik-signs-in-on-wifi
```

Nothing in the capture holds the password now: grep counts `0` lines with it. But after the sign-in
the portal sends Erik back to plain HTTP, and the session cookie has no `Secure` flag, so his browser
sends it with every request. The next request, and every one after it, put it in the capture. The attacker
picks the last one out and hands it to its own browser:

```attacker-terminal
grep -a -c 'secret=' /tmp/wifi/capture.log; grep -a -o 'nordvik_portal_session=[^;[:space:]]*' /tmp/wifi/capture.log | tail -1 | /opt/tools/use-cookie.py cleartext-login/naive
```

The attacker's page sets that cookie and opens the portal:

```attacker-web
phish/use-cookie-cleartext-login
```

Erik's Overview again, in the Victim pane, without the attacker ever knowing the password.

**3. Fixed.** Switch to *Fixed* (press `3`). The portal serves HTTPS only. The attacker empties the
capture again, and Erik's browser starts at `http://`, as a bookmark does:

```attacker-terminal
: > /tmp/wifi/capture.log
```

```victim-bot
erik-signs-in-on-wifi
```

It signs in, and the run still succeeds: Erik uses the portal as before. The attacker counts what is
left in the capture, then looks at what Erik's connections look like:

```attacker-terminal
grep -a -c 'secret=\|nordvik_portal_session=' /tmp/wifi/capture.log; grep -a -m1 -A2 'CONNECT, encrypted' /tmp/wifi/capture.log
```

`0` lines with a password or a cookie. The Wi-Fi saw the first request (an empty `GET`, answered
`308` to HTTPS), then a tunnel: a `CONNECT` and ciphertext. Erik's second, plain visit never reached
the Wi-Fi at all: his browser had learned from the `Strict-Transport-Security` header to use HTTPS.

## Why

The sign-in form posts to the page's own address, so over plain HTTP the password crosses the Wi-Fi:

```ts
formAction: "http",
```

and nothing sends a visitor to HTTPS, tells the browser to stay there or keeps the cookie off HTTP:

```ts
redirectToHttps: false,
hsts: false,
cookie: { secure: false },
```

- `redirectToHttps: false`: an `http://` address is answered, so a user who types or bookmarks it
  stays on HTTP, and so does everything after it.
- `cookie: { secure: false }`: the session cookie is sent over HTTP too. Without `Secure`, the flag
  that keeps a cookie off plain HTTP, protecting the password alone (the naive fix) protects
  nothing for the next hour: the cookie that follows it is the credential.

The naive fix changes one value, the one that guards the password:

```ts
formAction: "https",
```

- The other three lines stay as they were. A sign-in over HTTPS that lands back on HTTP leaves the
  session, and the page that holds the form (an HTTP page the attacker can rewrite), in the clear.

## Fix

`fixed.ts` turns plain HTTP away before the request is read, tells browsers to stay on HTTPS and
keeps the cookie off HTTP:

```ts
redirectToHttps: true,
hsts: "max-age=31536000; includeSubDomains",
cookie: { secure: true },
```

- **Redirect, then stop trusting HTTP.** A `GET` over HTTP gets a `308` to the same path on HTTPS; any
  other method gets a `403`, so a form posted over HTTP is refused, not processed, and nothing in
  its body is read.
- **HSTS** (`Strict-Transport-Security`, sent on HTTPS only): the browser goes to HTTPS by itself for a
  year, for the host and its subdomains, so even the first plain request of a later visit never leaves
  the machine.
- **`Secure` and `HttpOnly` cookie**: never sent over HTTP, and not readable by scripts.
- **HTTPS configuration is a job of its own**: a current protocol version, a certificate from a real
  CA, and the checks in the Transport Layer Security Cheat Sheet.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Plain HTTP shows everything to everyone on the path. Over HTTPS the same path carries only ciphertext.
- Protecting only the password is not enough: the session cookie is a credential too, and without the
  `Secure` flag a browser sends it over HTTP.
- Serve HTTPS only: redirect `http://` (and refuse to process anything but a `GET` over it), send
  HSTS on HTTPS, mark session cookies `Secure` and `HttpOnly`.
- HSTS protects every visit but the first. Against an attacker who rewrites the very first plain
  request (an active downgrade, as `sslstrip` does), the answer is HSTS preloading: the browser ships with
  the list, so even a first visit is HTTPS.
- Weakness: [CWE-319: Cleartext Transmission of Sensitive Information](https://cwe.mitre.org/data/definitions/319.html).
- Further reading: the [OWASP Transport Layer Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Transport_Layer_Security_Cheat_Sheet.html).
