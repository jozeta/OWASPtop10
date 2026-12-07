---
id: clickjacking
category: A05
vulnerability: Clickjacking
title: A prize game clicks the portal's Accept
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 80
cwe: CWE-1021
severity: 3
severity_reason: One click on the attacker's page gives her read access to the victim's invoices
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-6-field: customer
guide-7-field: secret
guide-7-submit: default
guide-12-field: customer
guide-13-field: secret
guide-13-submit: default
guide-1-why: Erik signs in to the customer portal, as he does every month.
guide-2-why: His password. His Overview opens with a card on top, Anna Berg asks to see your invoices, and he leaves it alone.
guide-3-why: The attacker's build view of her prize game. Her page frames the portal's Sharing requests page at half opacity, so the room sees the Accept button lined up under Claim your prize. Erik's own copy is the same page with the frame invisible.
guide-4-why: The victim bot is Erik in his own browser. He opens the prize game and clicks Claim your prize. The click goes through the button to the invisible portal page beneath and lands on Accept, with his cookie and his form's token.
guide-5-why: Erik's own Sharing page, in the Victim pane: Anna Berg can see your invoices. He never meant to accept.
guide-6-why: The naive fix sends the header on the Account pages only. Sign in again in this mode:
guide-7-why: The same password. Each mode has its own sessions.
guide-8-why: The same build view. The Sharing requests page is under Account, so it now says who may frame it, and the browser shows an error page in the frame. Nothing to click.
guide-9-why: The attacker's second build view frames the Overview instead. The same request has a card there, with its own Accept button, and the Overview sends no header.
guide-10-why: Erik plays the Overview's prize game. His click lands on the card's Accept.
guide-11-why: Erik's Sharing page again: Anna Berg can see your invoices, through the page the fix forgot.
guide-12-why: Fixed sends `frame-ancestors` on every answer of the portal. Sign in once more:
guide-13-why: And the password.
guide-14-why: The requests page in the attacker's frame: refused, an error page in its place.
guide-15-why: And the Overview: refused too. Erik's own portal still opens in the Victim pane, which is the site's one allowed frame.
summary-vulnerability: The portal sends no `frame-ancestors`, so any site can frame its Sharing requests page under a bait button.
summary-exploit: Erik clicks the attacker's prize game and his click lands on the framed Accept: Anna now reads his invoices.
summary-fix: Every answer carries `frame-ancestors` for the site itself, so the browser refuses the attacker's frame.
guide-5-highlight: Anna Berg can see your invoices.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Clickjacking_Defense_Cheat_Sheet.html
source: portal/src/variants/clickjacking
---

## What

In this lesson the victim bot plays Erik: he is someone else, in his own browser, and only a real click reaches a
frame from another origin (a script on the attacker's page can't press a button inside the portal's frame).

Anna Berg asked, through the portal, to see Erik's invoices. He would never agree, so the request waits on his
Sharing requests page and on his Overview. But the portal never says who may show its pages in a frame: it sends
no `frame-ancestors` (and no `X-Frame-Options`). So Anna's own website, a winter prize draw, puts the portal's
Sharing requests page in an invisible frame, its Accept button exactly under the big "Claim your prize" button.

That is **clickjacking**: the victim's click is real, on the real page, with his cookie and the form's own CSRF
token. He only can't see what he clicks.

## Demo

**1. Vulnerable.** Erik signs in. The customer name:

```victim
erik.lund
```

and his password:

```victim
lingonberry-2021
```

His Overview opens with Anna's request on top. Erik ignores it. This is how Anna built her prize game, the build
view she looks at while lining the frame up:

```attacker-web
csrf/prize-reveal
```

Behind the red dashed box is the portal's Sharing requests page for Erik, at half opacity: "Anna Berg asks to see
your invoices.", and its Accept button sits under the bait's centre. The trace shows `framing: no frame-ancestors on
/account/sharing/requests`. On Erik's copy of the page the frame is invisible. Erik plays the game:

```victim-bot
erik-plays-attacker-game csrf/prize
```

The bot's log ends with `frame: http://127.0.0.1:8082/v/clickjacking/vulnerable/account/sharing/requests`: the
portal let itself be framed, and the click went to it. The trace shows `sharing: erik.lund accepted anna.berg`.
Erik's own Sharing page:

```victim-link
account/sharing
```

"Anna Berg can see your invoices." Under Shared with you, Anna now reads Erik's three invoices.

**2. Naive fix.** Switch to *Naive fix* (press `2`) and sign in again:

```victim
erik.lund
```

```victim
lingonberry-2021
```

The same build view:

```attacker-web
csrf/prize-reveal
```

The frame holds Chromium's error page instead of the portal: the Sharing requests page is under Account, and
the fix sends `frame-ancestors` there. The trace shows `framing: frame-ancestors on /account/sharing/requests`. But
the same request has an Accept button on the Overview too. Anna's second build view frames that instead:

```attacker-web
csrf/prize-overview-reveal
```

The Overview's card lines up under the bait, and the trace shows `framing: no frame-ancestors on /overview` once
more (the first came when Erik's sign-in landed on his Overview). Erik plays this game:

```victim-bot
erik-plays-attacker-game csrf/prize-overview
```

The log ends with the portal's Overview address, and the trace shows `sharing: erik.lund accepted anna.berg` again.

```victim-link
account/sharing
```

"Anna Berg can see your invoices."

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in:

```victim
erik.lund
```

```victim
lingonberry-2021
```

The requests page in Anna's frame:

```attacker-web
csrf/prize-reveal
```

and the Overview:

```attacker-web
csrf/prize-overview-reveal
```

Both frames are Chromium's error page: every answer of the portal says that only its own site may frame it, and
Anna's page is not that site. A bot run would click on nothing, and the request stays pending. Erik's portal still
opens in the Victim pane, the one frame the site allows.

## Why

`vulnerable.ts` lets any site frame the portal:

```ts
const frameAncestors: FrameAncestors = () => undefined;
```

- With no `frame-ancestors`, the browser shows the page in any frame, on any site, made invisible
  (`opacity: 0.0001`) and moved so one button sits under the attacker's bait (`pointer-events: none` lets the click
  through).
- The click is Erik's own, on the portal's own page, so everything a server checks is right: his session cookie,
  the form's CSRF token and the portal's `Origin`. A01's `csrf-token-unchecked` ended the same way with a forged
  request, which a checked token stops; here nothing is forged, so the token does not help.
- Browsers don't send a `SameSite=Lax` cookie to a frame on another site, which blunts this across sites. But every
  subdomain of a site is the same site, and here every `127.0.0.1` port is, so the cookie goes along. The header is
  the defence.

The naive fix sends the header where the Sharing requests page lives:

```ts
const frameAncestors: FrameAncestors = (path, own) => (path.startsWith("/account/") ? own : undefined);
```

- Framing is decided page by page, and the attacker needs only one page with the button. The Overview's card
  answers the same request, so the fix protected a page and left the action.
- Express also matches routes case-insensitively, so even `/Account/sharing/requests` would have slipped past the
  prefix check.

## Fix

`fixed.ts` sends the header on every answer of the portal:

```ts
const frameAncestors: FrameAncestors = (_path, own) => own;
```

- **On every response.** The router's first middleware sets it before any route runs, so pages, redirects, 404s
  and error pages all carry it. Set it once for the whole site (a middleware, or the web server), never per route.
- **`frame-ancestors 'self'`, or `'none'`.** A production site sends `'self'` (it frames itself) or `'none'`.
  Here the presenter's origin stands in for the site itself, so the portal still shows in the Victim pane;
  `frame-ancestors` checks every ancestor, so the attacker's page between the two is refused.
- **`X-Frame-Options` for old browsers, paired with it.** `DENY` matches `frame-ancestors 'none'` and
  `SAMEORIGIN` matches `'self'`; browsers that know `frame-ancestors` use it and ignore `X-Frame-Options`. The lab
  sends neither: the presenter's frame stands in for the site itself, and `SAMEORIGIN` would refuse it.
- **Not a frame-busting script.** Code that tries to break out of a frame (`if (top !== self) …`) is stopped by
  the attacker's `sandbox` attribute, which blocks the page's scripts or its top navigation.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A page that may be framed by any site can have its buttons clicked by the site's visitors, unseen: their session,
  their CSRF token and their own click.
- Send `Content-Security-Policy: frame-ancestors 'self'` (or `'none'`) on every response, and the matching
  `X-Frame-Options: SAMEORIGIN` (or `DENY`) for old browsers.
- Protect the whole site, not the page you thought of: every page that can trigger an action is a target.
- Frame-busting scripts and `SameSite` cookies are not the defence; the header is.
- Weakness: [CWE-1021: Improper Restriction of Rendered UI Layers or Frames](https://cwe.mitre.org/data/definitions/1021.html).
- Further reading: the [OWASP Clickjacking Defense Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Clickjacking_Defense_Cheat_Sheet.html).
