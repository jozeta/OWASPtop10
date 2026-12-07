---
id: session-fixation
category: A07
vulnerability: Session fixation
title: The attacker picks Henrik's session id
target: intranet
entry: sso/login
modes: vulnerable, naive, fixed
order: 60
cwe: CWE-384
severity: 3
severity_reason: Takes over one staff member's session after they sign in
guide-1-why: The Victim pane is the attacker's own browser now. The link sets `NORDVIK_SSO=fixatedbyattacker7a7a7a7a7a7a7a7` for the intranet's path, then sends it to the real sign-in page.
guide-2-why: Henrik opens the same link in his own browser and signs in on the real page. Strict mode is off, so PHP accepts the made-up id as a session; the sign-in never regenerates the id, so it keeps it.
guide-3-why: The attacker's browser opens the directory with the id it chose: "Signed in as henrik.dahl", the systems administrator. Nobody typed a password here.
guide-4-why: Naive turns PHP's strict mode on. The same link in the attacker's browser: the sign-in page refuses the made-up id and hands out a new one.
guide-5-why: Henrik follows the same link. The trace shows `session … (a new id)`: his browser's planted id was replaced too.
guide-6-why: The attacker's browser has no signed-in session: the directory sends it to the sign-in page.
guide-7-why: The second link first opens the intranet's sign-in page itself, keeps the real id it is given, logs it and plants that one. Henrik follows it and signs in.
guide-8-why: The attacker reads the id from its log and replays it: `Signed in as henrik.dahl`. The id was real, so strict mode took it, and the sign-in kept it.
guide-9-why: Fixed gives the session a new id at the sign-in. Henrik follows the link with the real, issued id.
guide-10-why: The replay finds nothing: the id the attacker holds was deleted when Henrik signed in.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
source: intranet/src/variants/session-fixation
summary-vulnerability: PHP accepts any session id a browser brings (`use_strict_mode` off) and the sign-in keeps it, so an id chosen before it stays valid after.
summary-exploit: The attacker's link sets `NORDVIK_SSO` in Henrik's browser; he signs in on the real page, and the attacker's copy of the id is signed in as him.
summary-fix: Fixed calls `session_regenerate_id(true)` the moment the password is right: a new id, and the old session deleted.
guide-3-highlight: henrik.dahl
---

## What

A session id is the key to a signed-in session: whoever sends it is that user. Normally the server
picks it, and nobody else learns it. **Session fixation** turns that around: the attacker picks the
id first, gets it into the victim's browser, and waits for the victim to sign in with it. If the
sign-in keeps the id, the attacker's copy of it is now signed in too. No password is stolen, and the
victim sees nothing unusual: a link, then the real sign-in page.

Nordvik's staff intranet keeps its sessions with PHP's defaults. `session.use_strict_mode` is off,
so PHP accepts any session id a browser brings and makes a session of it, and the sign-in never
changes the id. The attacker needs a way to set the `NORDVIK_SSO` cookie in Henrik's browser. Here
it is the attacker's own web server on another port of `127.0.0.1`: cookies don't care about
ports, so a cookie that one port sets is sent to every port. In the real world it is a sibling
subdomain (`blog.example.com` setting a cookie for `.example.com`), an XSS anywhere on the site, or
a session id in a URL.

## Demo

**1. Vulnerable.** The Victim pane plays the attacker's own browser first. Open the attacker's link
in it: it sets `NORDVIK_SSO=fixatedbyattacker7a7a7a7a7a7a7a7` for the intranet's path and sends you
on to the real Nordvik sign-in:

```attacker-web
phish/sso
```

The address bar shows the intranet's sign-in page, nothing else. The attacker sends Henrik, the
systems administrator, the same link. He opens it in his own browser, which gets the same id, and
signs in on the real page:

```victim-bot
henrik-follows-attacker-link phish/sso
```

The trace strip shows `session fixatedb (the id the browser brought)` and
`signed in: henrik.dahl, session fixatedb`: his session has the attacker's id. Now the attacker's
browser, which holds the id it chose, opens the directory:

```victim-link
./
```

"Signed in as henrik.dahl" in the top bar. The attacker never saw a password, and nobody typed one
in this pane.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The developer
turns strict mode on: PHP now refuses an id it never issued and starts a new session instead. The
attacker's browser opens the same link:

```attacker-web
phish/sso
```

and Henrik follows it too:

```victim-bot
henrik-follows-attacker-link phish/sso
```

The trace shows `session … (a new id)`: the planted id was replaced on the sign-in page, in both
browsers. The attacker's directory is a sign-in page:

```victim-link
./
```

But strict mode only asks "did I issue this id?". So the attacker's second link first opens the
intranet's sign-in page itself, keeps the real id it is given, logs it, and tosses that one. Henrik
follows it and signs in:

```victim-bot
henrik-follows-attacker-link phish/sso-issued
```

The attacker reads the id from its log and replays it:

```attacker-terminal
sid=$(grep -o 'fixation: NORDVIK_SSO=[A-Za-z0-9,-]*' ~/collector.log | tail -1 | cut -d= -f2); curl -s -b "NORDVIK_SSO=$sid" http://intranet:8080/v/session-fixation/naive/ | grep -o 'Signed in as <strong>[^<]*' | sed 's/<[^>]*>//g'
```

`Signed in as henrik.dahl` again. The id was real, so strict mode took it, and the sign-in
kept it.

**3. Fixed.** Switch to *Fixed* (press `3`). Henrik follows the second
link, with an id the intranet really issued:

```victim-bot
henrik-follows-attacker-link phish/sso-issued
```

```attacker-terminal
sid=$(grep -o 'fixation: NORDVIK_SSO=[A-Za-z0-9,-]*' ~/collector.log | tail -1 | cut -d= -f2); curl -s -b "NORDVIK_SSO=$sid" http://intranet:8080/v/session-fixation/fixed/ | grep -o 'Signed in as <strong>[^<]*' | sed 's/<[^>]*>//g'
```

Nothing. The trace shows `session … (the id the browser brought)` on the sign-in page, then
`signed in: henrik.dahl, session …` with different first characters: the sign-in gave Henrik a new
id and deleted the old session. The id the attacker holds belongs to no one, and the made-up id of
the first link fares no better (strict mode refuses it, as in Naive).

## Why

`vulnerable.php` starts the session with strict mode off, which is also PHP's default:

```php
ini_set('session.use_strict_mode', '0');
```

- `session_start()` takes the id from the `NORDVIK_SSO` cookie, whatever it is, and creates a
  session of that name. An id the server never issued becomes a real session.

And the sign-in only writes who signed in, into the session it already has:

```php
$_SESSION['staff'] = $staff['username'];
```

- The id from before the sign-in is the id after it. Anyone who knew it before (because they chose
  it) is signed in now.

The naive fix turns strict mode on:

```php
ini_set('session.use_strict_mode', '1');
```

- That stops made-up ids, and is worth keeping. But the attacker can get a real id just by opening
  the sign-in page, and the sign-in still keeps whatever real id the browser brings.

## Fix

`fixed.php` gives the session a new id the moment the password is right, and deletes the old one
(`true`):

```php
session_regenerate_id(true);
$_SESSION['staff'] = $staff['username'];
```

- **A new id at every change of privilege.** At the sign-in, and again when a user steps up (an
  admin mode, a second factor). Every framework has this: `session_regenerate_id(true)` in PHP,
  `req.session.regenerate()` in Express, `changeSessionId()` in Java servlets. An id known before the
  sign-in is then worth nothing after it.
- **Delete the old session.** Without `true`, the old id keeps its old data, and stays a session
  until garbage collection removes it; with `true`, the old session file goes at once.
- **Strict mode too.** It is not the fix, but it means an id the server never issued is never a session:

```php
ini_set('session.use_strict_mode', '1');
```

- **Make tossing harder.** A cookie named with the `__Host-` prefix must be `Secure`, have
  `Path=/` and no `Domain`, so a sibling subdomain can't set or overwrite it. It needs HTTPS, and it
  does not stop another port of the same host, which is why the new id at the sign-in is the real fix.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Session fixation: the attacker chooses or obtains a session id, plants it in the victim's browser,
  and waits for the victim to sign in with it.
- Strict mode alone is a naive fix: the attacker asks the server for a real id first.
- Give the session a new id at the sign-in, and delete the old one: `session_regenerate_id(true)`.
  Keep strict mode on, and use `__Host-` cookies on HTTPS.
- Weakness: [CWE-384: Session Fixation](https://cwe.mitre.org/data/definitions/384.html).
- Further reading: the [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html),
  "Renew the Session ID After Any Privilege Level Change".
