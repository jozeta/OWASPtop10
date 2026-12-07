---
id: key-in-bundle
category: A02
vulnerability: Key management
title: The signing key is in the script everyone downloads
target: shop
entry: login
modes: vulnerable, naive, fixed
order: 50
cwe: CWE-321
severity: 3
severity_reason: Anyone who opens the Club app's script, or any member who asks its config API, signs any number of free points
summary-vulnerability: The Club script ships its HMAC signing key in `CLUB_CONFIG`, and the points API accepts any request signed with it.
summary-exploit: Anna reads the key from `app.js`, signs a request for 100 000 points and her Club page jumps to Gold.
summary-fix: No key reaches a client: the points API accepts only a signed-in admin session, a JSON body and the exact `Origin`.
guide-6-highlight: 104 120 points
guide-2-field: customer
guide-3-field: secret
guide-3-submit: default
copy: 3
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Key_Management_Cheat_Sheet.html
source: shop/src/variants/key-in-bundle
---

## What

The Nordvik Club app adds points with **signed requests**. The tablet in a store (and the app's script in
the browser) sends `POST api/club/points` with a body such as `{"member":"anna.berg","points":50,...}` and a
header `X-Nordvik-Signature`: the HMAC-SHA-256 of the body under a secret key. The server recomputes it
and grants whatever a valid signature asks for. That is sound only while **the key stays where the server
and the signer are the only ones who know it**.

Here the signer is the app's JavaScript, which runs in every member's browser. So the key has to be in the
browser too, and a key in the browser is a key in the hands of anyone who can press "view source". The
Demo reads it out of the script, signs a grant of 100 000 points for Anna Berg with it and watches her
Club page reach Gold. Then the developer moves the key out of the file (it is still on the client), and
finally keeps it off the client altogether.

## Demo

Anna is a Club member (4 120 points, Silver) with a shop account. She signs in to the shop in the Victim
pane first: one sign-in serves all three parts of this lesson. The sign-in page:

```victim-link
login
```

The username:

```victim
anna.berg
```

and the password:

```victim
midsommar-pole-7
```

**1. Vulnerable.** Anna's Club page loads the app's script, `club/app.js` (a "latest" alias that sends
the browser to the file's hashed name, as a CDN does). Open it in the Victim pane:

```victim-link
club/app.js
```

The first line holds the build's configuration (`const CLUB_CONFIG = {"signingKey":"DEMO-CLUB-SIGNING-KEY-NOT-REAL"};`),
the key in plain sight, for every visitor, signed in or not. The attacker's terminal reads the same
file, picks the key out, and signs and sends a grant of 100 000 points (the body, its signature and the
server's answer are printed):

```attacker-terminal
curl -s -o /dev/null -c ~/vulnerable.jar -d customer=anna.berg -d secret=midsommar-pole-7 http://10.68.0.11:3000/v/key-in-bundle/vulnerable/login && curl -sL http://10.68.0.11:3000/v/key-in-bundle/vulnerable/club/app.js | grep -o '"signingKey":"[^"]*' | cut -d'"' -f4 | /opt/tools/club-sign.py --key - --jar ~/vulnerable.jar http://10.68.0.11:3000/v/key-in-bundle/vulnerable/ anna.berg 100000
```

`status: 200`. The server cannot tell the attacker from the app: the signature is valid. Anna's page:

```victim-link
club
```

Gold, with more than 100 000 points, from her own Club page, in the shop's own layout.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The developer has been told that keys do not belong in
source files, and takes it out of the script: the app now fetches it from `api/club/config` after sign-in.
The script:

```victim-link
club/app.js
```

No key in the file. But the app has to get it from somewhere:

```victim-link
api/club/config
```

There it is again, as JSON, for Anna's own session. The config API hands the key to **every** signed-in
member, and the attacker is one (any customer is). Same signing, one more request:

```attacker-terminal
curl -s -o /dev/null -c ~/naive.jar -d customer=anna.berg -d secret=midsommar-pole-7 http://10.68.0.11:3000/v/key-in-bundle/naive/login && curl -s -b ~/naive.jar http://10.68.0.11:3000/v/key-in-bundle/naive/api/club/config | grep -o '"signingKey":"[^"]*' | cut -d'"' -f4 | /opt/tools/club-sign.py --key - --jar ~/naive.jar http://10.68.0.11:3000/v/key-in-bundle/naive/ anna.berg 100000
```

```victim-link
club
```

Gold again. Moving a secret from a file to an endpoint that serves it to everyone moves nothing.

**3. Fixed.** Switch to *Fixed* (press `3`). The script has no key, and there is no config API:

```victim-link
club/app.js
```

```victim-link
api/club/config
```

A 404. The attacker tries the old key anyway, signed correctly, with the session of an ordinary member:

```attacker-terminal
curl -s -o /dev/null -c ~/fixed.jar -d customer=anna.berg -d secret=midsommar-pole-7 http://10.68.0.11:3000/v/key-in-bundle/fixed/login && /opt/tools/club-sign.py --key DEMO-CLUB-SIGNING-KEY-NOT-REAL --jar ~/fixed.jar http://10.68.0.11:3000/v/key-in-bundle/fixed/ anna.berg 100000
```

`status: 403` and "Only Nordvik staff can change points.": the signature is never asked for. Anna's page:

```victim-link
club
```

Her real points and her real tier: Silver, 4 120.

## Why

The Club app is built with its configuration, and the key is part of it:

```ts
export const CLUB_CONFIG = { signingKey: "DEMO-CLUB-SIGNING-KEY-NOT-REAL" }; // secret-scan:allow // nosemgrep -- intentional demo vulnerability
```

The server's guard accepts any request signed with that same key:

```ts
authorize: ({ raw, signature }) => validSignature(CLUB_CONFIG.signingKey, raw, signature), // nosemgrep -- intentional demo vulnerability
```

- **A key that runs in the browser is public.** Anything a page's script knows, its reader knows: view
  source, the network tab, a `curl`. Minifying the script or hashing its name hides nothing.
- **A signature proves who knows the key, not who the person is.** The key is shared by every browser,
  so the server's "valid signature" means "someone who downloaded the script".

The naive fix keeps the key on the client and changes how it arrives:

```ts
configApi: () => ({ signingKey: SIGNING_KEY }), // nosemgrep -- intentional demo vulnerability
```

- **The API gives the key to anyone who asks.** A sign-in is not authority to hold a signing key: every
  customer signs in. The key is still shared by all the signers, and the server cannot tell them apart.
- The same guard, so the same forged request: the fix changed where the secret is read, not who holds it.

## Fix

The key never reaches a client. The staff session is the only authority: the server decides who may
change points from the session it already has, and no signature is asked for or accepted as proof:

```ts
authorize: ({ user, contentType, origin, host }) =>
    user.role === "admin" && /^application\/json\s*(;|$)/i.test(contentType ?? "") && origin !== undefined && host !== undefined && origin === `http://${host}`,
```

and says so when the answer is no:

```ts
refusal: "Only Nordvik staff can change points.",
```

- **No client signs.** Points move on the server, for the server's own reasons: an order, a staff
  action. A browser or a tablet that must act asks the server, as a signed-in user, and the server
  decides on its own records. A secret that has to be on a client is not a secret, so design the
  client not to need it.
- **If a signature is really needed** (a server calling a server), the key lives in a secret store or
  an environment the client never sees, is a long random value (`randomBytes(32)`), is **rotated**, and is
  one key per purpose. A key that has been in a script, a repository or a log is burned: replace it.
- **Least privilege on the route**, checked on the server for every request: here, the staff role.
- **A cookie alone is not enough for a state change.** Every 127.0.0.1 port is the same site, so another
  page could make a signed-in admin's browser send a form. The route also needs a JSON body (a form cannot
  send one without a preflight) from this shop's exact `Origin`.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A secret in a client (a script, an app bundle, a config API for members) is shared with everyone who
  can run the client. Keys belong on the server.
- Moving a key from a file to an endpoint that every user may call changes where it is read, not who has it.
- Decide authority on the server from its own records (session, role), not from a value the client holds.
- When a key does leak, rotate it and treat everything it signed as suspect.
- Weakness: [CWE-321: Use of Hard-coded Cryptographic Key](https://cwe.mitre.org/data/definitions/321.html).
- Further reading: the [OWASP Key Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Key_Management_Cheat_Sheet.html).
