---
id: csrf-auto-post
category: A01
vulnerability: Cross-site request forgery
title: A hidden form that changes where your refunds go
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 110
cwe: CWE-352
severity: 3
severity_reason: One victim's refunds go to the attacker's account, if they open the attacker's page
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-1-why: Erik is the victim. He signs in to the portal as he does every day.
guide-2-why: His password. He lands on My invoices. His refunds go to his own account, SE00 1111 2222 3333 4444 5555, as his Account page will show.
guide-3-why: The attacker's page, cut to the attack: a hidden frame, and a hidden form whose action is the portal's refund URL, with the attacker's IBAN, that a script submits into the frame.
guide-4-why: Erik opens the attacker's sale while signed in. The form posts itself with his session cookie, the same site as the portal, and the portal saves the attacker's IBAN.
guide-5-why: His Account page: "Refunds go to SE00 9999 8888 7777 6666 5555." His next refund goes to the attacker.
guide-6-why: The victim bot does the same in its own headless Chromium: it signs in as Erik, opens the decoy, then his Account page.
guide-7-why: The same decoy on Naive. The naive fix takes JSON only and refuses the form's urlencoded body: "Send JSON."
guide-8-why: His Account page is unchanged.
guide-9-why: The second decoy's form uses `enctype="text/plain"`. Its field's name and value are chosen so that `name=value` spells a JSON object.
guide-10-why: The body arrives as `{"iban":"SE00 9999 8888 7777 6666 5555","pad":"="}`. Naive reads any body as text and parses it as JSON, so the UPDATE runs.
guide-11-why: His Account page: the attacker's IBAN again.
guide-12-why: The bot opens the text/plain decoy in its own Chromium, which pins how a real browser encodes the form.
guide-13-why: The first decoy on Fixed: not `application/json`, so 415, and nothing changes.
guide-14-why: The text/plain decoy on Fixed: 415 too. Fixed also needs the exact Origin and the page's token in `X-CSRF-Token`, which no other site can send.
guide-15-why: His Account page: still his own IBAN.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html
source: portal/src/variants/csrf-auto-post
guide-5-highlight: SE00 9999 8888 7777 6666 5555
summary-vulnerability: Account's refund account changes on any POST Erik's browser sends, with no token and no `Origin` check, from a form on any page.
summary-exploit: The attacker's sale page auto-submits a hidden form into a hidden frame: Erik's refunds now go to `SE00 9999 8888 7777 6666 5555`.
summary-fix: Fixed parses only `application/json`, requires the exact `Origin` and the `X-CSRF-Token` from the page, which a form on another site can't send.
---

## What

The Nordvik portal's **Account** page says which bank account a customer's refunds are paid to. The
setting is a form that POSTs to `account/refund`, and the developer's reasoning was: "it's a POST, so
a link or an `<img>` can't change it."

But any page can submit a form to any address. The attacker's page holds a hidden form whose action is
the portal's refund URL, submits it from a script the moment the page loads, and points its `target`
at a hidden `<iframe>`, so the page itself never moves. Erik sees a sale. His browser has posted the
form, with his session cookie, and the portal has changed his refund account. This is **cross-site
request forgery** (CSRF) with a POST.

The portal does send `frame-ancestors`, which stops its answer from *rendering* inside the attacker's
frame. That is no defence here: the browser checks it when the answer arrives, after the portal has
handled the request. And as in the GET lesson, the attacker's `127.0.0.1:8091` and the portal's
`127.0.0.1:8082` are the same site, so Erik's `SameSite=Lax` cookie goes with the POST.

## Demo

Each part changes Erik's refund account, and the three modes share one database: reset the customer
portal before Naive and again before Fixed. A reset signs everyone out, so Erik signs in again each
time (the same name and password).

**1. Vulnerable.** Erik is the victim. Sign in to the portal in the Victim pane as him. The customer
name:

```victim
erik.lund
```

and the password:

```victim
lingonberry-2021
```

He lands on **My invoices**. His refunds go to his own account (his **Account** page says "Refunds go to SE00 1111 2222 3333 4444 5555.").

Now the attacker's page, a winter sale at Nordvik Outlet. Show its source from the attacker box:

```attacker-terminal
curl -s http://10.68.0.20:8000/csrf/refund/vulnerable | grep -A6 '<form'
```

The attack is the last element before `</main>`: a hidden `<iframe name="sink">` and a form with
`data-autosubmit`, `target="sink"` and one hidden field, `iban=SE00 9999 8888 7777 6666 5555`. The
page's script submits it as soon as the page is parsed. Open the page in the Victim pane, as if Erik
clicked a link to the sale while he is signed in:

```attacker-web
csrf/refund
```

He sees a sale and "Thanks for visiting!". The trace strip shows the portal's
`UPDATE customer_settings SET refund_iban = $1 WHERE customer_id = $2` with the attacker's IBAN and
Erik's id, 2. Open his Account page:

```victim-link
account
```

"Refunds go to SE00 9999 8888 7777 6666 5555." His next refund goes to the attacker. The victim bot
shows the same in its own headless Chromium: it signs in as Erik, opens the page, then his Account
page. Press **Run**:

```victim-bot
erik-opens-attacker-page csrf/refund
```

**2. Naive fix.** After the reset, switch to *Naive fix* (press `2`) and sign Erik in again in the
Victim pane. Someone has made the
endpoint "JSON only, since a form can't send JSON": the Account page's own form is now sent by a
script, `refund.js`, as JSON. Open the same decoy:

```attacker-web
csrf/refund
```

The trace strip shows `body: not text (application/x-www-form-urlencoded) → Send JSON.` His Account
page is unchanged:

```victim-link
account
```

"Refunds go to SE00 1111 2222 3333 4444 5555." But a form has a third encoding,
`enctype="text/plain"`, which sends each field as its name, `=` and its value, with no escaping at all.
The second decoy chooses the name and the value so that the `=` lands inside a JSON string:

```attacker-terminal
curl -s http://10.68.0.20:8000/csrf/refund-json/naive | grep -A7 '<form'
```

The field's name is `{"iban":"SE00 9999 8888 7777 6666 5555","pad":"` and its value is `"}`, so the
body is `{"iban":"SE00 9999 8888 7777 6666 5555","pad":"="}`. Open it:

```attacker-web
csrf/refund-json
```

The trace strip shows exactly that body, and the UPDATE runs. His Account page:

```victim-link
account
```

"Refunds go to SE00 9999 8888 7777 6666 5555." The bot shows the same in its own Chromium, which
pins how a real browser encodes the form:

```victim-bot
erik-opens-attacker-page csrf/refund-json
```

**3. Fixed.** After the reset, switch to *Fixed* (press `3`) and sign Erik in again. Open both
decoys:

```attacker-web
csrf/refund
```

```attacker-web
csrf/refund-json
```

Neither is `application/json`, so the portal answers 415 and touches nothing. His Account page:

```victim-link
account
```

"Refunds go to SE00 1111 2222 3333 4444 5555." Erik can still change it himself: the Account page's
form saves a new IBAN in every mode, and in this one `refund.js` sends it as JSON with the page's token
in an `X-CSRF-Token` header. Reset the customer portal to put the data back.

## Why

The route is the same in every mode, `POST account/refund`, and it runs
`UPDATE customer_settings SET refund_iban = $1 WHERE customer_id = $2` for whoever's cookie came with
the request. What a mode decides is how it reads that request. The vulnerable mode adds no parser of
its own, so the portal's global urlencoded parser has already turned the form into `req.body`, and it
takes the IBAN from there with no check of where the request came from:

```ts
parsers: [],
read: (req) => ({ iban: ibanOf(req.body) }),
```

A POST is not protected by being a POST. A form on any page can target any URL, a script can submit
it without a click, and a hidden frame hides the result. `frame-ancestors` only decides whether the
answer may be shown in a frame; by then the request has been handled.

The naive fix refuses a urlencoded body, but its parser reads every body as text, whatever the
`Content-Type`, and `JSON.parse`s it:

```ts
parsers: [express.text({ type: "*/*", limit: "2kb" })],
return { iban: ibanOf(JSON.parse(raw)) };
```

`type: "*/*"` is the hole. A form can send three encodings: urlencoded, multipart and `text/plain`.
`text/plain` is `name=value` followed by a line break, unescaped, so the attacker writes JSON in the
name and closes it in the value. `JSON.parse` doesn't mind the trailing line break, and the extra
`pad` key is ignored. "Forms can't send JSON" is true only if the server checks that what it got was
JSON, not just something that parses as JSON.

## Fix

The fixed mode parses only JSON, refuses anything that isn't `application/json`, and then checks where
the request came from and that it carries the session's token:

```ts
parsers: [express.json({ limit: "2kb" })],
if (!isJson(req, d)) return { status: 415, error: REFUND_MESSAGES.sendJson };
if (!checkOrigin(req, d)) return { status: 403, error: REFUND_MESSAGES.foreign };
if (!sameToken(req.get("x-csrf-token") ?? "", user.csrf)) return { status: 403, error: REFUND_MESSAGES.expired };
```

- **A strict content type.** `isJson` accepts only `application/json` (and writes the refused type to
  the trace). A form can only send urlencoded, multipart or `text/plain`. Another origin can send
  `Content-Type: application/json` (or a custom header such as `X-CSRF-Token`) only with `fetch`,
  and the browser then sends a CORS *preflight* first. The portal never answers one with permission,
  so the real request is never sent. CORS works per origin, so this holds for a same-site page on
  another port too.
- **The exact Origin.** `checkOrigin` requires `Origin: http://127.0.0.1:8082`; browsers send `Origin`
  on every POST, and a missing one is refused.
- **A token.** `refund.js` reads the session's token from `<main data-csrf>` and sends it as
  `X-CSRF-Token`; `sameToken` compares it in constant time. Another site can't read the portal's
  pages, so it can't know the token.

`SameSite` isn't among them: the attacker's other port is the same site, so the cookie goes anyway.

The diff below is the real change between the vulnerable and the fixed mode.

## Recap

- A POST is not a CSRF defence: any page can submit a form to any URL, without a click, into a hidden
  frame. `frame-ancestors` hides the answer, not the request.
- "JSON only" is a defence only if the server checks the `Content-Type`: a `text/plain` form can spell
  a JSON body, and a parser that reads any type as text accepts it.
- Every state-changing request needs a check another site can't pass: a session-bound token, plus an
  exact `Origin` check. A strict `application/json` type adds a CORS preflight the attacker can't get
  past.
- `SameSite` is per site, not per origin: other ports and sibling subdomains are the same site.
- Weakness: [CWE-352: Cross-Site Request Forgery (CSRF)](https://cwe.mitre.org/data/definitions/352.html).
- Further reading: the [OWASP Cross-Site Request Forgery Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).
