---
id: session-logout
category: A07
vulnerability: Insufficient session expiration
title: Sign out that leaves Anna's session alive
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 70
cwe: CWE-613
severity: 2
severity_reason: A session lives on after sign-out; needs access to the old session
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
source: portal/src/variants/session-logout
---

## What

A signed-in browser holds a session cookie, and with "Keep me signed in" a second one: a
**remember-me** token that is valid for 30 days and gets a new session whenever the first one is
gone. Either cookie, sent by anyone, is the customer.

So Sign out has one job: make both worthless. Deleting them from the browser is not that. A copy may
already be elsewhere: an infostealer on the laptop, a shared computer, a cookie lifted by one of the
XSS lessons. If the server still accepts the session, or still honours the remember-me token, the
copy keeps working after Anna has signed out and walked away. This is **insufficient session
expiration**.

Here Anna's own copy of her cookies stands in for a stolen one: the attacker box signs in as her,
copies the cookie jar, signs out with the original and replays the copy.

## Demo

Anna's own copy of her cookies stands in for a stolen one. The attacker box signs in as her with
*Keep me signed in*, copies the cookie jar, signs out with the original and replays the copy in the
Victim pane, which is the attacker's own browser here.

**1. Vulnerable.** First look at the portal as the Victim pane sees it: nobody is signed in, so Anna's
invoices ask for a sign-in.

```victim-link
invoices
```

Now the attacker box signs in as Anna with *Keep me signed in*:

```attacker-terminal
curl -s -c ~/vulnerable.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/session-logout/vulnerable/login -d customer=anna.berg -d secret=midsommar-pole-7 -d remember=on
```

`303 -> …/invoices`, and the jar holds `nordvik_portal_session` and `nordvik_portal_remember`. Copy
the jar (the stolen copy), then sign out with the original:

```attacker-terminal
cp ~/vulnerable.jar ~/stolen-vulnerable.jar && curl -s -b ~/vulnerable.jar -c ~/vulnerable.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/session-logout/vulnerable/logout
```

`303 -> …/login`, and both cookies are gone from `~/vulnerable.jar`. To Anna, she is signed out. Hand the
session cookie from the copy to the attacker's page:

```attacker-terminal
/opt/tools/jar-cookie.py ~/stolen-vulnerable.jar nordvik_portal_session | /opt/tools/use-cookie.py session-logout/vulnerable
```

and open it in the Victim pane:

```attacker-web
phish/use-cookie-session-logout
```

Anna's invoices, as `anna.berg`: the portal still honours a session its owner ended. The trace strip
says it plainly: `signed out anna.berg: session still open on the server, remember-me token still
valid`.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The developer now ends the session on the server
at Sign out. The same four steps from the attacker box:

```attacker-terminal
curl -s -c ~/naive.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/session-logout/naive/login -d customer=anna.berg -d secret=midsommar-pole-7 -d remember=on
```

```attacker-terminal
cp ~/naive.jar ~/stolen-naive.jar && curl -s -b ~/naive.jar -c ~/naive.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/session-logout/naive/logout
```

The copied session cookie is dead now:

```attacker-terminal
/opt/tools/jar-cookie.py ~/stolen-naive.jar nordvik_portal_session | /opt/tools/use-cookie.py session-logout/naive
```

```attacker-web
phish/use-cookie-session-logout
```

The sign-in page. But a thief copies the whole jar, not one cookie. Add the remember-me cookie:

```attacker-terminal
/opt/tools/jar-cookie.py ~/stolen-naive.jar nordvik_portal_remember | /opt/tools/use-cookie.py session-logout/naive
```

and open the page again; it sets both cookies:

```attacker-web
phish/use-cookie-session-logout
```

`Welcome back, anna.berg`. The session is gone, so the portal did what "Keep me signed in"
promises: it found a valid remember-me token and started a new session. The trace shows `signed out
anna.berg: session ended, remember-me token still valid`, then `restored from remember-me for
anna.berg`.

**3. Fixed.** Switch to *Fixed* (press `3`) and run the same steps for `fixed`:

```attacker-terminal
curl -s -c ~/fixed.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/session-logout/fixed/login -d customer=anna.berg -d secret=midsommar-pole-7 -d remember=on
```

```attacker-terminal
cp ~/fixed.jar ~/stolen-fixed.jar && curl -s -b ~/fixed.jar -c ~/fixed.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/session-logout/fixed/logout
```

```attacker-terminal
/opt/tools/jar-cookie.py ~/stolen-fixed.jar nordvik_portal_session | /opt/tools/use-cookie.py session-logout/fixed
```

```attacker-web
phish/use-cookie-session-logout
```

```attacker-terminal
/opt/tools/jar-cookie.py ~/stolen-fixed.jar nordvik_portal_remember | /opt/tools/use-cookie.py session-logout/fixed
```

```attacker-web
phish/use-cookie-session-logout
```

The sign-in page both times: the whole jar gets nothing, because the portal answers with the same
redirect and deletes the dead remember-me cookie. The trace shows `signed out anna.berg: session ended,
remember-me token revoked`.

## Why

`vulnerable.ts` signs out by talking to the browser only:

```ts
ctx.clearCookies(); res.redirect(303, "login");
```

- `clearCookies()` sends `Set-Cookie` headers that expire both cookies. The browser that sent the
  request obeys; a copy of the cookies anywhere else does not even hear about it.
- The session itself lives on the server, and nothing here ends it. It stays valid until it times
  out or the portal restarts, so the copied cookie is as good as before.

The naive fix ends the session first:

```ts
ctx.sessions.destroy(ctx.token); ctx.clearCookies(); res.redirect(303, "login");
```

- That kills the session cookie, everywhere. But the remember-me token is a second credential, and
  it is still in `remember_tokens`, valid for 30 days. When a request comes with no live session and
  a valid token, the portal starts a new one, exactly as designed. Sign out ended the session and left
  the key that makes new ones.

## Fix

`fixed.ts` ends, on the server, everything that can start a session for this browser:

```ts
ctx.sessions.destroy(ctx.token);
await ctx.revokeRemember();
```

`revokeRemember()` deletes this browser's row from `remember_tokens` (looked up by the SHA-256 of the
cookie), so no copy of the token works again. Only then does it clear both cookies and send the
browser to the sign-in page.

- **End the session on the server.** Delete it from the session store (`req.session.destroy()` in
  Express, `session_destroy()` in PHP, `invalidate()` in Java servlets). Expiring the cookie is a
  courtesy to the browser, not the logout.
- **Revoke every token that can start a session.** Remember-me tokens, refresh tokens, API tokens
  issued to this sign-in: revoke them on the server. A token that can mint a session is a session.
- **Store remember-me tokens hashed, use them once.** Here the table holds only the SHA-256, and a
  token that starts a session is deleted and replaced by a new one, so a copy is dead once the owner
  has used the token. That only helps when the owner goes first: if a thief uses the copy first, the
  owner's token dies instead, and the thief's new token outlives the owner's Sign out. Production
  systems therefore also revoke the whole token family (every token descended from the same sign-in)
  when a used token shows up again; this portal does not. Give tokens a hard expiry (30 days here)
  and keep the session itself short.
- **Sign out on one device is not sign out everywhere.** Anna's phone keeps its own session and
  token: that is what she expects. Offer *Sign out everywhere* as well, which would end every session
  of the customer (`sessions.destroyUser`) and delete all of their tokens. This portal already does
  part of that automatically after a password change: a reset deletes all of the customer's
  remember-me tokens in every mode and ends their sessions in the mode where the password changed.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Sign out has to end the session on the server; deleting cookies in the browser leaves every copy
  working.
- A remember-me token is a credential of its own: revoke it at Sign out, or it quietly starts a new
  session for whoever holds a copy.
- Keep such tokens hashed, single-use and short-lived, and offer Sign out everywhere.
- Weakness: [CWE-613: Insufficient Session Expiration](https://cwe.mitre.org/data/definitions/613.html).
- Further reading: the [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html),
  "Manual Session Expiration", and the [Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html).
