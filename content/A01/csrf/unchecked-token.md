---
id: csrf-token-unchecked
category: A01
vulnerability: Cross-site request forgery
title: A CSRF token that nobody checks
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 120
cwe: CWE-352
severity: 3
severity_reason: The attacker gets read access to one victim's invoices, if they open the attacker's page
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html
source: portal/src/variants/csrf-token-unchecked
---

## What

The Nordvik portal's **Account → Sharing** page lets a customer give someone, their accountant for
example, access to their invoices: type a username and press **Share**. That person then sees the
invoices under **Shared with you**. The developer knew about CSRF, so the form carries a hidden `csrf`
field with the session's token.

But a token is only a defence if the server compares it. This one never does. The attacker, Anna, is a
customer too: she opens her own Sharing page, copies the form, token and all, and puts it on her own
page with her username in it. Any page Erik opens while signed in can submit that form, and the portal
adds Anna to the people who can see his invoices. This is **cross-site request forgery** (CSRF) through
a token that is sent but not checked.

As in the other CSRF lessons, the attacker's `127.0.0.1:8091` and the portal's `127.0.0.1:8082` are the
same site, so Erik's `SameSite=Lax` cookie goes with the forged POST.

## Demo

**1. Vulnerable.** Erik is the victim. Sign in to the portal in the Victim pane as him. The customer
name:

```victim
erik.lund
```

and the password:

```victim
lingonberry-2021
```

Open his Sharing page:

```victim-link
account/sharing
```

"People who can see your invoices: nobody." Now the attacker's page, a winter sale at Nordvik Outlet.
Show its source from the attacker box:

```attacker-terminal
curl -s http://10.68.0.20:8000/csrf/sharing/vulnerable | grep -A7 '<form'
```

The attack is the last element before `</main>`: a hidden form with `username=anna.berg` and the `csrf`
token Anna copied from her own Sharing form. It is not Erik's token, and it doesn't need to be. The
page's script submits the form into a hidden frame as soon as the page is parsed. Open the page in the
Victim pane, as if Erik clicked a link to the sale while he is signed in:

```attacker-web
csrf/sharing
```

He sees a sale and "Thanks for visiting!". The trace strip shows `csrf field: sent → accepted` and the
portal's `INSERT INTO delegates (owner_id, delegate_id) VALUES ($1, $2) ON CONFLICT DO NOTHING` with
Erik's id, 2, and Anna's, 3. His Sharing page:

```victim-link
account/sharing
```

"People who can see your invoices: anna.berg." The victim bot shows the same in its own headless
Chromium: it signs in as Erik, opens the page, then his Account page. Press **Run**:

```victim-bot
erik-opens-attacker-page csrf/sharing
```

Anna collects. From the attacker box, sign in as her and keep the session cookie,

```attacker-terminal
curl -s -c ~/portal.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/csrf-token-unchecked/vulnerable/login -d customer=anna.berg -d secret=midsommar-pole-7
```

then read her **Shared with you** page:

```attacker-terminal
curl -s -b ~/portal.jar http://portal:3000/v/csrf-token-unchecked/vulnerable/shared | grep -o 'NV-2021-0[0-9]*'
```

`NV-2021-0187`, `NV-2021-0144` and `NV-2021-0101`: Erik's three invoices. In the browser her page
says "Erik Lund shares 3 invoices with you".

**2. Naive fix.** Reset the customer portal first: Anna is on Erik's list now, and all three modes share
one database. The reset also signs everyone out. Switch to *Naive fix* (press `2`) and sign Erik in
again in the Victim pane, with the same name and password. Someone has added the comparison: a token
that doesn't match the session's is refused. Open the same decoy:

```attacker-web
csrf/sharing
```

The trace strip shows `csrf field: sent → refused`: the portal answered 403, "Your session has expired.
Reload the page and try again.", in the hidden frame. His Sharing page:

```victim-link
account/sharing
```

"People who can see your invoices: nobody." But the comparison runs only when the form has a `csrf`
field. The second decoy is the same page without it:

```attacker-terminal
diff <(curl -s http://10.68.0.20:8000/csrf/sharing/naive) <(curl -s http://10.68.0.20:8000/csrf/sharing-notoken/naive)
```

Open it:

```attacker-web
csrf/sharing-notoken
```

The trace strip shows `csrf field: missing → accepted` and the INSERT. His Sharing page:

```victim-link
account/sharing
```

"People who can see your invoices: anna.berg." The bot shows the same in its own Chromium:

```victim-bot
erik-opens-attacker-page csrf/sharing-notoken
```

Anna signs in on this mode,

```attacker-terminal
curl -s -c ~/portal.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/csrf-token-unchecked/naive/login -d customer=anna.berg -d secret=midsommar-pole-7
```

and reads Erik's invoices again:

```attacker-terminal
curl -s -b ~/portal.jar http://portal:3000/v/csrf-token-unchecked/naive/shared | grep -o 'NV-2021-0[0-9]*'
```

**3. Fixed.** Reset the customer portal first, then switch to *Fixed* (press `3`) and sign Erik in
again. Open both decoys:

```attacker-web
csrf/sharing
```

```attacker-web
csrf/sharing-notoken
```

The trace strip shows `origin: http://127.0.0.1:8091 → refused` for each: the portal answered 403,
"This request did not come from the portal." His Sharing page:

```victim-link
account/sharing
```

"People who can see your invoices: nobody." Anna signs in on this mode,

```attacker-terminal
curl -s -c ~/portal.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/csrf-token-unchecked/fixed/login -d customer=anna.berg -d secret=midsommar-pole-7
```

and finds nothing to read: the command prints no invoice number.

```attacker-terminal
curl -s -b ~/portal.jar http://portal:3000/v/csrf-token-unchecked/fixed/shared | grep -o 'NV-2021-0[0-9]*'
```

Erik can still share his invoices himself: his own Sharing form comes from the portal and carries his
session's token. Reset the customer portal to put the data back.

## Why

The route is the same in every mode, `POST account/sharing`: it looks up the username and runs
`INSERT INTO delegates (owner_id, delegate_id) VALUES ($1, $2) ON CONFLICT DO NOTHING` for whoever's
cookie came with the request. What a mode decides is whether the request may go ahead, and the
vulnerable mode's check lets everything through:

```ts
sharingRouter(deps, () => undefined);
```

The token is rendered into the form and sent back, and that is all. A token that is never compared is
decoration: any value passes, including one the attacker copied from her own account.

The naive fix compares it, but only when the field is there:

```ts
"csrf" in req.body && req.body.csrf !== u.csrf ? SHARING_MESSAGES.expired : undefined,
```

`"csrf" in req.body &&` is the hole. The attacker controls which fields her form sends, so she leaves
the token out, and a missing token skips the check. A check that the attacker can switch off by
sending less is no check. The same mistake shows up as "validate the token if the header is present",
or a token that is checked only on some content types.

## Fix

The fixed mode requires the portal's exact Origin and this session's own token, compared in constant
time:

```ts
if (!checkOrigin(req, d)) return SHARING_MESSAGES.foreign;
if (!sameToken(field(req, FIELD_CSRF), u.csrf)) return SHARING_MESSAGES.expired;
```

- **Required.** A missing field reads as `""`, and `sameToken` never matches an empty token, so leaving
  the field out is refused like a wrong value.
- **Bound to the session.** The token is compared with the one this session was given at sign-in. A real
  token of another session, such as the one Anna copied from her own form, is refused.
- **Constant time.** `sameToken` checks the byte length, then compares with `timingSafeEqual`, so the
  time a comparison takes says nothing about how much of a guess was right.
- **The exact Origin.** `checkOrigin` requires `Origin: http://127.0.0.1:8082`; browsers send `Origin`
  on every POST, and a missing one is refused.

`SameSite` isn't among them: the attacker's other port is the same site, so the cookie goes anyway.

The diff below is the real change between the vulnerable and the fixed mode.

## Recap

- A CSRF token is a defence only if the server compares it on every state-changing request. Rendering
  it into the form does nothing by itself.
- Never make the check depend on the request: "compare it if it is there" lets the attacker skip it by
  leaving it out. Missing means refused.
- Compare the token with the one bound to this session, in constant time; a valid token of another
  session must fail.
- Add an exact `Origin` check. `SameSite` is per site, not per origin: other ports and sibling
  subdomains are the same site.
- Weakness: [CWE-352: Cross-Site Request Forgery (CSRF)](https://cwe.mitre.org/data/definitions/352.html).
- Further reading: the [OWASP Cross-Site Request Forgery Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).
