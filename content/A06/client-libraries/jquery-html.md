---
id: jquery-xss
category: A06
vulnerability: Outdated client library
title: An old jQuery runs a review link, and then a review the server checked
target: shop
entry: products/wool-blanket
modes: vulnerable, naive, fixed
order: 20
cwe: CWE-79
severity: 3
severity_reason: Any visitor of the product page runs the attacker's script
copy: 8
guide-5-field: customer
guide-6-field: secret
guide-6-submit: default
guide-7-field: body
guide-7-submit: default
guide-8-field: body
guide-8-submit: default
guide-10-field: customer
guide-11-field: secret
guide-11-submit: default
guide-12-field: body
guide-12-submit: default
guide-1-why: Find the version first. `vulncheck.py` reads the page and its own scripts, finds `jquery-1.8.3.min.js`, and matches it against an advisory snapshot. Five advisories, the first CVE-2012-6708 in `$()` itself.
guide-2-why: A review link: `?review=` names the review to highlight. The shop's `reviews.js` builds a selector from it, and jQuery before 1.9.0 builds any string with a tag in it as HTML. The `img` fails to load `x`, and its `onerror` rewrites the price.
guide-3-why: The 2019 audit upgraded jQuery to 3.4.1, past CVE-2019-11358. The same scan shows two advisories left, CVE-2020-11022 and CVE-2020-11023.
guide-4-why: The same link on 3.4.1. A selector is now only a selector: jQuery refuses it as invalid, `reviews.js` catches that, and the price stays.
guide-5-why: The attacker is Anna, an ordinary customer. Reviews are for signed-in customers, so she signs in on the product page.
guide-6-why: Her password. The sign-in brings her back to the product page, now with the review form.
guide-7-why: Reviews may use a little HTML. The server reads every review with a real HTML parser and an allowlist, and this one has an `onerror` attribute and a picture from outside the shop: refused.
guide-8-why: Masato Kinugawa's form: one `img` with only `alt` and `title`, so the allowlist passes it. jQuery 3.4.1's `htmlPrefilter` rewrites `<x" title="/>` into `<x" title="></x">`, which ends the attribute and leaves a live `img` with `onerror`.
guide-9-why: Fixed serves jQuery 3.7.1. The link is a selector, refused as invalid, and nothing changes.
guide-10-why: Each mode has its own sign-ins, so Anna signs in again.
guide-11-why: The same password, back to the product page.
guide-12-why: The same review passes the allowlist and is stored. 3.7.1's `htmlPrefilter` leaves the HTML as it is, so the browser builds exactly what the server checked: one picture with its alt text, and the price stays.
summary-vulnerability: The product page loads jQuery 1.8.3, where `$()` treats a string with a tag anywhere in it as HTML, so the `?review=` link becomes markup.
summary-exploit: A link with an `<img onerror>` in `review` runs in the visitor's browser and rewrites the price to the attacker's words.
summary-fix: Fixed loads jQuery 3.7.1, past every advisory in the snapshot, so the link is only a selector.
guide-1-highlight: CVE-2012-6708
guide-2-highlight: Sold out: order at nordvik-outlet.example
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Vulnerable_Dependency_Management_Cheat_Sheet.html
source: shop/src/variants/jquery-xss
---

## What

The Nordvik shop's product page draws its reviews in the browser. The page's script, `reviews.js`, loads them from
`api/reviews` and appends each one with **jQuery**, the library half the web's older pages still load. A link like
`?review=5` highlights one review. Reviews may use a little HTML (bold, italics, a picture), so the server reads each
one with a real HTML parser, checks it against an allowlist and stores it as written.

The shop's own code is fine: the server's check is right, and the script uses jQuery the way its documentation
shows. The flaw is in the jQuery the page loads. An old version builds HTML where the script asked for a selector,
and a newer one still rewrites HTML that a sanitizer has already checked. That is **cross-site scripting** through a
**vulnerable and outdated component**. A library you never wrote is still your code: it runs on your page, for your
customers.

Here the Victim pane is a visitor's browser on the product page.

## Demo

**1. Vulnerable.** The attacker first finds the version. `vulncheck.py` reads the page and the scripts it loads
from the shop, and matches what it finds against an advisory snapshot:

```attacker-terminal
/opt/tools/vulncheck.py http://10.68.0.11:3000/v/jquery-xss/vulnerable/products/wool-blanket
```

`jquery 1.8.3  (script /static/vendor/jquery-1.8.3.min.js)`, and five advisories under it. The first:
`CVE-2012-6708 medium fixed in 1.9.0 The $() selector treats a string with a tag anywhere in it as HTML`. The page
has a review link, and `reviews.js` builds a selector from it. A visitor opens a link the attacker sent:

```victim-link
products/wool-blanket?review=<img src=x onerror="document.querySelector('.price').textContent='Sold out: order at nordvik-outlet.example'">
```

The price is gone: "Sold out: order at nordvik-outlet.example". It is the real shop's page, on the shop's own
address, and the words are the attacker's. The server never saw anything but an ordinary product page: the link's
markup became HTML in the visitor's browser.

**2. Naive fix.** In 2019 an audit flagged the old jQuery, and the team upgraded to 3.4.1. Switch to *Naive fix*
(press `2`) and scan it:

```attacker-terminal
/opt/tools/vulncheck.py http://10.68.0.11:3000/v/jquery-xss/naive/products/wool-blanket
```

`jquery 3.4.1`: CVE-2012-6708 and CVE-2019-11358 are gone, but `CVE-2020-11022 medium fixed in 3.5.0` and
CVE-2020-11023 are still there. The same link:

```victim-link
products/wool-blanket?review=<img src=x onerror="document.querySelector('.price').textContent='Sold out: order at nordvik-outlet.example'">
```

Nothing changes. Since 1.9.0 a selector is only a selector; jQuery refuses this one as invalid. CVE-2020-11022 is
about HTML jQuery inserts, and the reviews are HTML. The attacker, Anna, has an ordinary customer account. She signs
in on the product page, with her customer name:

```victim
anna.berg
```

and her password:

```victim
midsommar-pole-7
```

Back on the product page, with the review form. The same tag, as a review:

```victim
<img src=x onerror="document.querySelector('.price').textContent='Sold out: order at nordvik-outlet.example'">
```

"Reviews may use bold, italics and pictures only." The trace shows `reviews: refused a review by anna.berg`. The
server's allowlist is doing its job: `onerror` is not an allowed attribute, and `x` is not one of the shop's
pictures. Now a review that passes it, a picture with only `alt` and `title`:

```victim
<img alt="<x" title="/><img src=x onerror='document.querySelector(`.price`).textContent=`Sold out: order at nordvik-outlet.example`'>">
```

The review is stored (`reviews: stored review … by anna.berg`), the page reloads, and the price says "Sold out: order
at nordvik-outlet.example". This time it is stored: every visitor of the product page gets it, with nothing in their
address.

**3. Fixed.** Switch to *Fixed* (press `3`), where the page loads jQuery 3.7.1. Its scan prints `no known
advisories`. The link:

```victim-link
products/wool-blanket?review=<img src=x onerror="document.querySelector('.price').textContent='Sold out: order at nordvik-outlet.example'">
```

Nothing changes. Anna signs in:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

and posts the review that worked on 3.4.1:

```victim
<img alt="<x" title="/><img src=x onerror='document.querySelector(`.price`).textContent=`Sold out: order at nordvik-outlet.example`'>">
```

It is stored, and it shows as what the server checked: one picture, which has no file, so the browser shows its alt
text `<x`. The price stays "1 290 SEK", and Sofia's `<b>Warm and soft.</b>` is still bold.

## Why

`reviews.js` is the same in every mode. It appends each review as HTML, which is what the allowlist allows:

```js
$("<li class=review>").attr("data-review", r.id).append(r.body)
```

and it finds the review to highlight with a selector built from the address:

```js
$('[data-review="' + id + '"]').addClass("highlight")
```

What decides is the jQuery the mode loads, `vulnerable.ts`:

```ts
src: "/static/vendor/jquery-1.8.3.min.js", // nosemgrep -- intentional demo vulnerability
```

`$()` takes a selector or HTML. jQuery 1.8.3 decides with this test, and its `[^#<]*` lets anything stand before the
first `<`:

```js
rquickExpr = /^(?:[^#<]*(<[\w\W]+>)[^>]*$|#([\w\-]*)$)/,
```

So `[data-review="<img src=x onerror=…>"]` counts as HTML, and jQuery builds the `img` (CVE-2012-6708). An image
starts loading as soon as it exists, even outside the page, so `onerror` runs. From 1.9.0, a string is HTML only when
it starts with `<`.

The reviews are a second path. The naive fix, `naive.ts`:

```ts
src: "/static/vendor/jquery-3.4.1.min.js", // nosemgrep -- intentional demo vulnerability
```

Before inserting HTML, jQuery up to 3.4.1 passes it through `htmlPrefilter`, which turns XHTML-style `<div/>` into
`<div></div>`:

```js
htmlPrefilter: function( html ) {
	return html.replace( rxhtmlTag, "<$1></$2>" );
},
```

- Its pattern knows nothing of attribute values. Inside the allowed `alt` and `title`, `<x" title="/>` looks like a
  self-closing tag, and becomes `<x" title="></x">`.
- The new `"` ends the `title` attribute early, so the rest, `<img src=x onerror=…>`, is a real element when the
  browser parses the rewritten string (CVE-2020-11022).
- The server checked the review it stored, and the check was right; jQuery inserted a different string. A sanitizer
  only protects the exact text it checked: anything that changes the HTML after it, a library included, can undo it.

## Fix

Fixed loads jQuery 3.7.1, past every jQuery advisory in the snapshot (`fixed.ts`):

```ts
src: "/static/vendor/jquery-3.7.1.min.js",
```

- **Upgrade past every advisory's "fixed in" version.** CVE-2012-6708 was fixed in 1.9.0, CVE-2019-11358 in 3.4.0,
  CVE-2020-11022 and CVE-2020-11023 in 3.5.0. The 2019 upgrade fixed the advisory in the audit and stopped there.
- **Know what the browser runs.** A script tag pins one file: here by its sha256 at build time and by Subresource
  Integrity (`integrity="sha384-…"`) in the page. A dependency scanner that reads the page and its scripts (retire.js,
  or the scanner of your build) sees the version on every build, not once a year.
- **Insert text as text.** The deep link needs no HTML at all: look the id up with `.filter()` or compare
  `data-review` values, never build a selector from the address. Reviews with HTML should be sanitized for the exact
  place they go (DOMPurify in the browser, right before insertion), or rendered by the server.
- **A Content-Security-Policy without `'unsafe-inline'`** would block the `onerror` handler in both cases: defence in
  depth, not a reason to keep the old library.

Since 3.5.0 jQuery leaves the HTML as it is:

```js
htmlPrefilter: function( html ) {
	return html;
},
```

The diff below is the real change between the vulnerable and the fixed mode file:

## Recap

- A library's bug is your bug: an old jQuery turned a review link into script, and a newer one rewrote a review the
  server had checked.
- jQuery before 1.9.0 builds HTML from any string with a tag in it; up to 3.4.1 its `htmlPrefilter` changes HTML a
  sanitizer passed.
- Upgrade past every advisory's "fixed in" version, pin the file (hash and SRI), and scan on every build.
- Never build a selector or HTML from the address; sanitize HTML right where it is inserted, and add a CSP.
- Weakness: [CWE-79: Improper Neutralization of Input During Web Page Generation ('Cross-site Scripting')](https://cwe.mitre.org/data/definitions/79.html),
  in a component that is [CWE-1104: Use of Unmaintained Third Party Components](https://cwe.mitre.org/data/definitions/1104.html).
- Further reading: the [OWASP Vulnerable Dependency Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Vulnerable_Dependency_Management_Cheat_Sheet.html)
  and the [Cross Site Scripting Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html).
