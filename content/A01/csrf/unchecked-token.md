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
guide-6-field: customer
guide-7-field: secret
guide-7-submit: default
guide-9-field: customer
guide-10-field: secret
guide-10-submit: default
guide-1-why: Erik is the victim. He signs in to the portal as he does every day.
guide-2-why: His password. He lands on My invoices. Nobody else can see his invoices yet: his Sharing page lists no one.
guide-3-why: The attacker's page, cut to the attack: a hidden form with `username=anna.berg` and the `csrf` token Anna copied from her own Sharing form. It is not Erik's token.
guide-4-why: Erik opens the attacker's sale while signed in. The form posts itself with his session cookie, and the portal never compares the token: Anna is added to the people who see his invoices.
guide-5-why: Anna collects. Back to the sign-in page, to sign in as her (a new sign-in replaces Erik's cookie).
guide-6-why: Anna's own username: she is the attacker, and a customer too.
guide-7-why: Her own password. She lands on her own invoices.
guide-8-why: Shared with you: "Erik Lund shares 3 invoices with you", with his invoice numbers, amounts and due dates.
guide-9-why: After the reset, Anna signs in on Naive to watch her Shared with you page.
guide-10-why: Her password.
guide-11-why: The victim bot signs in as Erik in its own Chromium and opens the decoy with the copied token. The naive fix compares the token now: `csrf field: sent → refused`.
guide-12-why: Anna's Shared with you: nobody shares with her. The copied token was refused.
guide-13-why: The same decoy without the `csrf` field. The naive fix compares the token only when the field is there: `csrf field: missing → accepted`.
guide-14-why: Shared with you again: "Erik Lund shares 3 invoices with you". Leaving the token out switched the check off.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html
source: portal/src/variants/csrf-token-unchecked
guide-8-highlight: Erik Lund shares 3 invoices with you
summary-vulnerability: Account → Sharing's form carries a `csrf` token, but the server never compares it with the session's.
summary-exploit: Anna's sale page posts the Sharing form with her own copied token: the portal adds her to Erik's sharing list, and she reads his invoices under Shared with you.
summary-fix: Fixed requires the exact `Origin` and this session's own token, compared in constant time by `sameToken`; a missing field is refused.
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

He lands on **My invoices**; nobody else can see his invoices yet (Account → Sharing lists no one). Now the attacker's
page, a winter sale at Nordvik Outlet. Show its source from the attacker box:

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
Erik's id, 2, and Anna's, 3. Now Anna collects. Sign in as her in the Victim pane:

```victim-link
login
```

```victim
anna.berg
```

```victim
midsommar-pole-7
```

and open her **Shared with you** page:

```victim-link
shared
```

"Erik Lund shares 3 invoices with you": `NV-2021-0187`, `NV-2021-0144` and `NV-2021-0101`, with their
amounts and due dates.

**2. Naive fix.** Reset the customer portal first: Anna is on Erik's list now, and all three modes
share one database. Then switch to *Naive fix* (press `2`). Someone has added the comparison: a token
that doesn't match the session's is refused. Anna signs in in the Victim pane to watch her page:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

This time Erik is the victim bot: it signs in as him in its own headless Chromium and opens the same
decoy. Press **Run**:

```victim-bot
erik-opens-attacker-page csrf/sharing
```

The trace strip shows `csrf field: sent → refused`: the portal answered 403, "Your session has expired.
Reload the page and try again.", in the decoy's hidden frame. Anna's page:

```victim-link
shared
```

"Nobody shares their invoices with you yet." But the comparison runs only when the form has a `csrf`
field. The second decoy is the same page without it. Have the bot open it:

```victim-bot
erik-opens-attacker-page csrf/sharing-notoken
```

The trace strip shows `csrf field: missing → accepted` and the INSERT. Anna's page:

```victim-link
shared
```

"Erik Lund shares 3 invoices with you" again.

**3. Fixed.** After a reset, on *Fixed* (press `3`) both decoys are refused before the token is even
read, `origin: http://127.0.0.1:8091 → refused` ("This request did not come from the portal."), and
Anna's Shared with you stays empty. Erik can still share his invoices himself: his own Sharing form
comes from the portal and carries his session's token. Reset the customer portal to put the data back.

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
