---
id: csrf-get
category: A01
vulnerability: Cross-site request forgery
title: A GET link that changes where your invoices go
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 100
cwe: CWE-352
severity: 3
severity_reason: One victim's invoices go to the attacker, if they open the attacker's page
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-7-field: customer
guide-8-field: secret
guide-8-submit: default
guide-13-field: customer
guide-14-field: secret
guide-14-submit: default
guide-1-why: Erik is the victim. He signs in to the portal as he does every day.
guide-2-why: His password. He lands on My invoices. His e-invoices go to his own address, erik.lund@nordvik.example, as his Account page will show.
guide-3-why: The attacker's page, as the attacker box fetches it, cut to the attack: a 1 × 1 `<img>` whose `src` is the portal's e-invoice link with the attacker's address.
guide-4-why: Erik opens the attacker's sale while he is signed in. His browser loads the image, so it requests the link with his session cookie: the decoy's other port is the same site.
guide-5-why: His Account page: "E-invoices go to billing@nordvik-outlet.example." The GET link saved whatever address it was given.
guide-6-why: The victim bot does the same in its own headless Chromium: it signs in as Erik, opens the decoy, then his Account page.
guide-7-why: After the reset Erik is signed out; he signs in on Naive.
guide-8-why: His password.
guide-9-why: The same decoy. The naive fix refuses a request whose `Referer` is another origin's, and the trace shows `referer: http://127.0.0.1:8091/ → refused`.
guide-10-why: His Account page is unchanged: erik.lund@nordvik.example.
guide-11-why: The same sale, but its `<img>` has `referrerpolicy="no-referrer"`. The check lets a missing Referer through: `referer: none → allowed`.
guide-12-why: His Account page: the attacker's address again.
guide-13-why: After the reset Erik signs in on Fixed.
guide-14-why: His password.
guide-15-why: The decoy on Fixed: the GET link changes nothing any more, it only shows a confirm page.
guide-16-why: His Account page: still erik.lund@nordvik.example.
guide-17-why: The link itself, opened by hand: "Send your e-invoices to billing@nordvik-outlet.example?" and a Confirm button, which posts a form with this session's token. An image can't press it.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html
source: portal/src/variants/csrf-get
guide-5-highlight: billing@nordvik-outlet.example
summary-vulnerability: Account's e-invoice address changes on a plain GET, `account/einvoice?email=…`, which any page Erik opens can send with his cookie.
summary-exploit: The attacker's sale page holds a 1 × 1 `<img>` with that link: Erik's invoices now go to `billing@nordvik-outlet.example`.
summary-fix: Fixed's GET only asks; the change is a POST that needs the portal's exact `Origin` and the session's synchronizer token (`sameToken`).
---

## What

The Nordvik portal's **Account** page says where a customer's e-invoices go. The setting started as
the link in a confirmation email ("Send my invoices to this address"), so changing it is a plain GET:
`account/einvoice?email=…`. The form on the Account page submits to the same link.

A GET that changes something can be sent by any page the customer opens. An `<img>` whose `src` is
that link makes the browser request it, with the customer's session cookie, and the portal can't tell
that request from one its own form made. This is **cross-site request forgery** (CSRF): the attacker
can't read the answer, but doesn't need to. The change is done.

The attacker's page is on `127.0.0.1:8091` and the portal on `127.0.0.1:8082`. Ports don't make
sites: to the browser they are one site, so Erik's `SameSite=Lax` session cookie goes with every
request that page makes to the portal.

## Demo

**1. Vulnerable.** Erik is the victim here. Sign in to the portal in the Victim pane as him. The
customer name:

```victim
erik.lund
```

and the password:

```victim
lingonberry-2021
```

He lands on **My invoices**. His e-invoices go to his own address (his **Account** page says "E-invoices go to erik.lund@nordvik.example.").
Now the attacker's side. Nordvik Outlet is a page the attacker controls: a winter sale, and one more
line at the bottom. Show the page's source from the attacker box:

```attacker-terminal
curl -s http://10.68.0.20:8000/csrf/einvoice/vulnerable | grep -A4 '<img'
```

The whole attack is the last element before `</main>`: a 1 × 1 `<img>` whose `src` is the portal's
e-invoice link with the attacker's address. Open the page in the Victim pane, as if Erik clicked a
link to the sale while he is signed in to the portal:

```attacker-web
csrf/einvoice
```

He sees a sale. His browser has also requested the image, and the trace strip shows what reached the
portal: `referer: http://127.0.0.1:8091/` and
`UPDATE customer_settings SET einvoice_email = $1 WHERE customer_id = $2` with Erik's id, 2. The
cookie went: the decoy is on the same site. Open his Account page:

```victim-link
account
```

"E-invoices go to billing@nordvik-outlet.example." From now on his invoices, with his name, address
and amounts, go to the attacker. The victim bot does the same in its own headless Chromium: it signs
in as Erik, opens the page, and then his Account page. Press **Run**:

```victim-bot
erik-opens-attacker-page csrf/einvoice
```

**2. Naive fix.** Reset the customer portal first: Erik's address is the attacker's now, and all
three modes share one database. The reset also signs everyone out. Then switch to *Naive fix* (press
`2`) and sign Erik in again:

```victim
erik.lund
```

```victim
lingonberry-2021
```

Someone has added a check to the link: a request whose `Referer` is another origin's is refused. The
decoy's other port makes it another origin, though it is the same site. Open the same decoy:

```attacker-web
csrf/einvoice
```

The trace strip shows `referer: http://127.0.0.1:8091/ → refused`. His Account page is unchanged:

```victim-link
account
```

"E-invoices go to erik.lund@nordvik.example." The check only refuses a *foreign* Referer. A request
with no Referer at all goes through, and the attacker decides whether there is one: the second page is
the same sale, but its `<img>` has `referrerpolicy="no-referrer"`, so the browser sends none. Open it:

```attacker-web
csrf/einvoice-quiet
```

`referer: none → allowed`, and the UPDATE runs. His Account page:

```victim-link
account
```

"E-invoices go to billing@nordvik-outlet.example."

**3. Fixed.** Reset the customer portal first, then switch to *Fixed* (press `3`) and sign Erik in
again:

```victim
erik.lund
```

```victim
lingonberry-2021
```

Open the decoy:

```attacker-web
csrf/einvoice
```

His Account page:

```victim-link
account
```

"E-invoices go to erik.lund@nordvik.example." The link still works for the email it came from, but it
only asks. Open it yourself:

```victim-link
account/einvoice?email=billing@nordvik-outlet.example
```

"Send your e-invoices to billing@nordvik-outlet.example?" and a **Confirm** button. The decoy's
`<img>` got this page too, and an image can't press a button. **Confirm** posts a form with a token
that only this session's pages carry, and the portal checks that the POST comes from its own origin.
The Account page's own form saves a new address in every mode.

Reset the customer portal to put the data back.

## Why

The vulnerable mode registers the GET link's handler, and the handler saves:

```ts
router.get("/account/einvoice", async (req, res) => {
const email = await e.email(req, res, user, req.query[FIELD_EMAIL]);
await e.save(req, res, user, email);
```

`e.save` runs `UPDATE customer_settings SET einvoice_email = $1 WHERE customer_id = $2` for whoever's
cookie came with the request. Nothing asks where the request came from.

GET is meant to be safe: it reads, it doesn't change. Browsers, link previews and prefetchers send
GETs without asking anyone, and every page can make one with an `<img>`, a `<link>` or a plain link.
A change behind a GET is one that any page can make for you.

The naive fix keeps the GET and checks the `Referer` first:

```ts
const r = req.get("referer");
const foreign = r && !r.startsWith(PORTAL_ORIGIN + "/");
if (foreign) return e.refuse(req, res, user, 403, EINVOICE_MESSAGES.foreign);
```

`r &&` is the hole. When there is no Referer, the check refuses nothing. A missing Referer is normal:
a referrer policy, a privacy extension or a proxy can drop it, so a check that refused it would lock
out real customers. And the page making the request chooses: `referrerpolicy="no-referrer"` on the
`<img>` is all it takes. A Referer check that lets "none" through protects against nothing an attacker
does on purpose.

**SameSite doesn't help between ports.** Ports don't make sites: `127.0.0.1:8091` and
`127.0.0.1:8082` are one site, so a `Lax` (or even `Strict`) cookie goes along, as it would from any
sibling subdomain on the internet (a taken-over `campaign.nordvik.example`). And a `Lax` cookie still
goes with a cross-site top-level GET, so a GET that changes something survives even there: the
attacker sends Erik a link instead.

## Fix

The fixed mode's GET link changes nothing: it checks the address and shows a confirm page with a POST
form. The change moves to a POST handler, which checks two things before it touches the row:

```ts
e.send(res, e.confirmPage(req, user, email));
router.post("/account/einvoice", async (req, res) => {
if (!checkOrigin(req, d)) return e.refuse(req, res, user, 403, EINVOICE_MESSAGES.foreign);
if (!sameToken(e.field(req, FIELD_CSRF), user.csrf)) return e.refuse(req, res, user, 403, EINVOICE_MESSAGES.expired);
```

- **The exact Origin.** `checkOrigin` requires `Origin: http://127.0.0.1:8082`. Browsers send `Origin`
  on every cross-origin POST, and a page can't change it; a missing one is refused.
- **A token.** The confirm page and the Account form carry the session's **synchronizer token**, 64
  random hex characters made with the session, as a hidden field. Another site can make Erik's browser
  post, but it can't read the portal's pages, so it can't know the token. `sameToken` compares it in
  constant time (`timingSafeEqual`, after a length check on the bytes).

Neither depends on `SameSite`: the attacker's other port is the same site, so the cookie goes anyway.

A further layer is **Fetch Metadata**: browsers send `Sec-Fetch-Site`, and a state-changing request
whose value isn't `same-origin` can be refused before any handler runs. For this attacker the value
is `same-site`, so a rule that allowed `same-site` would let it through: allow `same-origin` only.

The diff below is the real change between the vulnerable and the fixed mode.

## Recap

- A GET never changes state. Links, images, prefetchers and previews send GETs without the user
  deciding anything.
- Every state-changing request needs a check another site can't pass: a session-bound CSRF token, plus
  an exact `Origin` check. Fetch Metadata (`Sec-Fetch-Site: same-origin`) is a further layer.
- A Referer check that lets a missing Referer through is no check: the attacker's page can send none.
- `SameSite` is per site, not per origin: other ports and sibling subdomains are the same site, and
  `Lax` still sends the cookie on a cross-site top-level GET. It is defence in depth, never the
  defence.
- Weakness: [CWE-352: Cross-Site Request Forgery (CSRF)](https://cwe.mitre.org/data/definitions/352.html).
- Further reading: the [OWASP Cross-Site Request Forgery Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).
