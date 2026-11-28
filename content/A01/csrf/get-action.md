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
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html
source: portal/src/variants/csrf-get
---

## What

The Nordvik portal's **Account** page says where a customer's e-invoices go. The setting started as
the link in a confirmation email ("Send my invoices to this address"), so changing it is a plain GET:
`account/einvoice?email=…`. The form on the Account page submits to the same link.

A GET that changes something can be sent by any page the customer opens. An `<img>` whose `src` is
that link makes the browser request it, with the customer's session cookie, and the portal can't tell
that request from one its own form made. This is **cross-site request forgery** (CSRF): the attacker
can't read the answer, but doesn't need to. The change is done.

The attacker's page is on `127.0.0.1:8091` and the portal on `127.0.0.1:8082`: two origins, but one
**site**, because a site is the scheme and the host, and the port doesn't count. So Erik's
`SameSite=Lax` session cookie goes with every request that page makes to the portal, an `<img>`
included.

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

He lands on **My invoices**. His **Account** page says "E-invoices go to erik.lund@nordvik.example."
Now the attacker's side. Nordvik Outlet is a page the attacker controls: a winter sale, and one more
line at the bottom. Show the page's source from the attacker box:

```attacker-terminal
cat /opt/pages/csrf-einvoice.html
```

The whole attack is the last line before `</main>`: a 1 × 1 `<img>` whose `src` is the portal's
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
`2`) and sign Erik in again in the Victim pane, with the same name and password. Someone has added a
check to the link: a request whose `Referer` is another site's is refused. Open the same decoy:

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

"E-invoices go to billing@nordvik-outlet.example." The bot shows the same in its own Chromium:

```victim-bot
erik-opens-attacker-page csrf/einvoice-quiet
```

**3. Fixed.** Reset the customer portal first, then switch to *Fixed* (press `3`) and sign Erik in
again. Open the decoy:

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

The vulnerable and naive portals change the address in the handler of the GET link,
`p.router.get("/account/einvoice", …)`, which runs `UPDATE customer_settings SET einvoice_email = $1`
for whoever's cookie came with the request. The vulnerable mode turns that on with no check at all:

```ts
export const vulnerable: ModeFactory = (deps) => einvoiceRouter(deps, { change: "get" });
```

GET is meant to be safe: it reads, it doesn't change. Browsers, link previews and prefetchers send
GETs without asking anyone, and every page can make one with an `<img>`, a `<link>` or a plain link.
A change behind a GET is one that any page can make for you.

The naive fix checks the `Referer`:

```ts
const r = req.get("referer");
return r && !r.startsWith(PORTAL_ORIGIN + "/") ? "This request came from another site." : undefined;
```

`r &&` is the hole. When there is no Referer, the check refuses nothing. A missing Referer is normal:
a referrer policy, a privacy extension or a proxy can drop it, so a check that refused it would lock
out real customers. And the page making the request chooses: `referrerpolicy="no-referrer"` on the
`<img>` is all it takes. A Referer check that lets "none" through protects against nothing an attacker
does on purpose.

**SameSite doesn't help between ports.** `SameSite` is about *sites*, not origins. For an address
like `127.0.0.1`, which has no registrable domain, the site is the scheme and the host; the port is
not part of it. `http://127.0.0.1:8091` and `http://127.0.0.1:8082` are the same site, so a `Lax` (or
even `Strict`) cookie goes with every request between them, and the browser sends
`Sec-Fetch-Site: same-site`. On the internet the same-site attacker is any sibling subdomain: a
taken-over `campaign.nordvik.example` is the same site as `portal.nordvik.example`. A *cross-site*
page does lose something: a `Lax` cookie is left off its subresource requests (the `<img>`) and its
POSTs, but it is still sent on a cross-site top-level GET navigation, so a GET that changes something
survives even there: the attacker sends Erik a link instead. Chromium treats a cookie without
`SameSite` as `Lax`, with a two-minute allowance for top-level POSTs after it is set; the portal sets
`Lax` explicitly, so the allowance never applies. Firefox and Safari use the same definition of a
site.

## Fix

The fixed portal never changes anything on a GET. The link from the email shows a confirm page, and
the change is a POST:

```ts
export const fixed: ModeFactory = (deps) => einvoiceRouter(deps, { change: "post" });
```

The POST handler checks two things before it touches the row, and neither depends on `SameSite`:

- `checkOrigin(req, deps)`: the `Origin` header must be exactly `http://127.0.0.1:8082`. Browsers
  send `Origin` on every cross-origin POST, and a page can't change it; a missing one is refused.
- `sameToken(bodyField(req, FIELD_CSRF), user.csrf)`: a **synchronizer token**, 64 random hex
  characters made with the session and put in the portal's own forms as a hidden field. Another site
  can make Erik's browser post, but it can't read the portal's pages, so it can't know the token. The
  comparison is constant-time (`timingSafeEqual`, after a length check).

A further layer is **Fetch Metadata**: browsers send `Sec-Fetch-Site`, and a state-changing request
whose value isn't `same-origin` can be refused before any handler runs. For this attacker the value
is `same-site`, so a rule that allowed `same-site` would let it through: allow `same-origin` only.

The diff below is the real change between the vulnerable and the fixed mode; the confirm page and the
POST handler it switches on are in `einvoice.ts`, next to the GET handler.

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
