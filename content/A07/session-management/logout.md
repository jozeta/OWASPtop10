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
guide-1-why: Anna signs in with "Keep me signed in". Her browser gets two cookies, the session and a 30-day remember-me token; the jar is the thief's copy of them.
guide-2-why: Anna signs out. Her browser sends the same cookies and is told to forget them. The thief's copy is not touched.
guide-3-why: The thief hands the copied session cookie to the attacker's page, which stands in for the attacker's own browser.
guide-4-why: The page sets the cookie and opens the portal: "Welcome back, anna.berg", after she signed out. The trace: `session still open on the server, remember-me token still valid`.
guide-5-why: Naive ends the session on the server at Sign out. The same sign-in, with "Keep me signed in".
guide-6-why: Anna signs out again.
guide-7-why: The copied session cookie alone.
guide-8-why: The sign-in page: that session is dead now. The naive fix works for the session.
guide-9-why: But a thief copies the whole jar. The remember-me cookie goes to the page too.
guide-10-why: "Welcome back, anna.berg": no session, so the portal did what "Keep me signed in" promises and started a new one. The trace: `restored from remember-me for anna.berg`.
guide-11-why: Fixed ends the session and revokes the remember-me token at Sign out. The same sign-in.
guide-12-why: Anna signs out.
guide-13-why: The copied session cookie.
guide-14-why: The sign-in page.
guide-15-why: Then the remember-me cookie as well: the whole jar.
guide-16-why: The sign-in page again: the token's row is gone, so no copy of it works. The trace: `session ended, remember-me token revoked`.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
source: portal/src/variants/session-logout
guide-4-highlight: Welcome back, anna.berg
summary-vulnerability: Sign out only clears the browser's cookies: the session stays open on the server and the remember-me token stays valid for 30 days.
summary-exploit: Anna signs out, yet a copy of her session cookie from the jar still opens `anna.berg`'s invoices.
summary-fix: Fixed destroys the session on the server and revokes the remember-me token, then clears both cookies.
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

Here a cookie jar on the attacker box stands in for the stolen copy: Anna signs in with *Keep me
signed in*, and her cookies land in the jar. She signs out with the same cookies (`curl -b`, which
only reads the jar, so the copy stays as it was). Then the thief replays the same jar in the Victim
pane, the attacker's own browser: the session cookie alone, then the whole jar.

## Demo

**1. Vulnerable.** Anna signs in, with *Keep me signed in*:

```attacker-terminal
/opt/tools/portal-login.py session-logout/vulnerable anna.berg midsommar-pole-7 --remember --jar ~/anna-vulnerable.jar
```

`anna.berg: 303 -> /v/session-logout/vulnerable/invoices`, and the jar holds Anna's two cookies,
`nordvik_portal_session` and `nordvik_portal_remember`. Now she signs out. Her browser sends the
same cookies; the thief's copy in the jar stays as it is:

```attacker-terminal
curl -s -b ~/anna-vulnerable.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/session-logout/vulnerable/logout
```

`303 -> …/login`: to Anna, she is signed out. Hand the session cookie from the copy to the attacker's
page:

```attacker-terminal
/opt/tools/jar-cookie.py ~/anna-vulnerable.jar nordvik_portal_session | /opt/tools/use-cookie.py session-logout/vulnerable
```

and open it in the Victim pane:

```attacker-web
phish/use-cookie-session-logout
```

"Welcome back, anna.berg" and her invoices: the portal still honours a session its owner ended. The
trace strip says it plainly: `signed out anna.berg: session still open on the server, remember-me
token still valid`.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The developer now ends the session on the server
at Sign out. The same sign-in and sign-out:

```attacker-terminal
/opt/tools/portal-login.py session-logout/naive anna.berg midsommar-pole-7 --remember --jar ~/anna-naive.jar
```

```attacker-terminal
curl -s -b ~/anna-naive.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/session-logout/naive/logout
```

The copied session cookie alone:

```attacker-terminal
/opt/tools/jar-cookie.py ~/anna-naive.jar nordvik_portal_session | /opt/tools/use-cookie.py session-logout/naive
```

```attacker-web
phish/use-cookie-session-logout
```

The sign-in page: the session is dead now. But a thief copies the whole jar, not one cookie. Add the
remember-me cookie:

```attacker-terminal
/opt/tools/jar-cookie.py ~/anna-naive.jar nordvik_portal_remember | /opt/tools/use-cookie.py session-logout/naive
```

and open the page again; it sets both cookies:

```attacker-web
phish/use-cookie-session-logout
```

"Welcome back, anna.berg". The session is gone, so the portal did what "Keep me signed in"
promises: it found a valid remember-me token and started a new session. The trace shows `signed out
anna.berg: session ended, remember-me token still valid`, then `restored from remember-me for
anna.berg`.

**3. Fixed.** Switch to *Fixed* (press `3`) and run the same steps for `fixed`:

```attacker-terminal
/opt/tools/portal-login.py session-logout/fixed anna.berg midsommar-pole-7 --remember --jar ~/anna-fixed.jar
```

```attacker-terminal
curl -s -b ~/anna-fixed.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/session-logout/fixed/logout
```

```attacker-terminal
/opt/tools/jar-cookie.py ~/anna-fixed.jar nordvik_portal_session | /opt/tools/use-cookie.py session-logout/fixed
```

```attacker-web
phish/use-cookie-session-logout
```

```attacker-terminal
/opt/tools/jar-cookie.py ~/anna-fixed.jar nordvik_portal_remember | /opt/tools/use-cookie.py session-logout/fixed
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
