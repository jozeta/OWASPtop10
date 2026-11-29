---
id: xss-reflected
category: A03
vulnerability: Cross-site scripting
title: A search term that runs as code
target: shop
entry: search
modes: vulnerable, naive, fixed
order: 100
cwe: CWE-79
severity: 2
severity_reason: Runs script in one victim's browser, if they open a crafted link
guide-1-field: q
guide-1-submit: default
guide-4-field: q
guide-4-submit: default
guide-5-field: q
guide-5-submit: default
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html
source: shop/src/variants/xss-reflected
---

## What

The Nordvik shop's **Search** page repeats what you looked for: `Results for “wool”`. It does that
in two places. The term goes into the heading, and an inline script hands it to the shop's search
analytics. Both times the term is pasted into the page exactly as typed.

So a search term is not only text: if it contains a tag, the browser builds an element from it; if it
contains a quote, it ends the JavaScript string around it. This is **reflected cross-site
scripting**: the request carries the payload and the response reflects it back as code. The attacker
needs only a link, because the term travels in the address.

## Demo

**1. Vulnerable.** First a normal search: type `wool` in *Search products* and press Search. The
heading says `Results for “wool”` and the blanket is listed. Now search for a tag instead of a word:

```victim
<img src=x onerror="document.querySelector('h1').textContent='Our shop has moved: nordvik-outlet.example'">
```

The heading now reads "Our shop has moved: nordvik-outlet.example". The browser built an `img` from
the term, could not load `x`, and ran the `onerror` code, which rewrote the page. The page is the
real shop; the words are the attacker's.

**2. The link the attacker emails.** Nobody types that into a search box. They click a link. Open
this one, as a customer would:

```victim-link
search?q=<img src=x onerror="document.querySelector('h1').textContent='Our shop has moved: nordvik-outlet.example'">
```

Same page, same rewritten heading, and the customer typed nothing. The address is the attack.

**3. The same page from the attacker box.** The raw tag is in the HTML the shop sends:

```attacker-terminal
curl -s -G http://shop:3000/v/xss-reflected/vulnerable/search --data-urlencode "q=<img src=x onerror=\"document.querySelector('h1').textContent='Our shop has moved: nordvik-outlet.example'\">" | grep -o '<h1>.*</h1>'
```

**4. Naive fix.** Switch to *Naive fix* (press `2`) and try the tag again:

```victim
<img src=x onerror="document.querySelector('h1').textContent='Our shop has moved: nordvik-outlet.example'">
```

The heading now shows the tag as text: the shop encodes `<` and `>`. But the term is also inside
the analytics script, in a JavaScript string, and there the angle brackets never mattered. A quote
does:

```victim
";document.querySelector('h1').textContent='Our shop has moved: nordvik-outlet.example';//
```

The quote ends the string, the next statement is ours, and `//` comments out the rest of the line.
The heading is rewritten again.

**5. Fixed.** Switch to *Fixed* (press `3`) and try both: each is shown as plain text in the heading
and nothing runs. `wool` still works. Reset the shop afterwards if you want a clean trace.

## Why

Two lines in `vulnerable.ts` write the term into the page:

```ts
heading: new Safe(`Results for “${q}”`),
script: new Safe(`<script>window.searchTerm = "${q}";</script>`),
```

`Safe` is the shop's way to say "this is already markup, do not escape it". Here it is not.

- In the heading the term is **HTML**. `<img …>` becomes an element, and an `onerror` attribute is
  script the browser runs when the image fails.
- In the script the term is inside a **JavaScript string**. HTML-looking text means nothing there,
  but `"` closes the string and `;` starts a new statement.
- The same text lands in two different contexts, and each one has its own special characters. That
  is why the naive fix failed: it encodes for the HTML context (`<`, `>`) and ignores the string
  context (`"`, `\`, a line break). There is no one escape that is right everywhere. **The context
  decides the encoding.**
- The search term comes from the address, so anyone who can get a customer to open a link controls
  it. The script then runs with the shop's origin: it can read and change everything on the page.

## Fix

In `fixed.ts` each place gets the encoding its context needs:

```ts
heading: html`Results for “${q}”`,
script: new Safe(`<script type="application/json" id="search-data">${JSON.stringify({ term: q }).replace(/</g, "\\u003c")}</script>`),
strictCsp(presenterOrigin)
```

- **HTML body: HTML-encode.** The `html` tag turns `<`, `>`, `&` and quotes into entities, so the term
  is text in the heading.
- **No inline script at all.** The term goes into a JSON data block that nothing executes, and the
  shop's own `analytics.js` reads it. `JSON.stringify` escapes the quotes, and `<` becomes `\u003c`, so
  the term can never close the block with `</script>`.
- **Defence in depth: a Content-Security-Policy.** `script-src 'self'` means the browser runs only
  the shop's own script files: no inline script and no `onerror` handler, even if some other page
  forgets to encode. It is a second layer, not a replacement: the encoding is the fix.

Other contexts need other encodings: an attribute value must be quoted and encoded, a URL must be
validated and percent-encoded, and a JavaScript string should be avoided by passing data as JSON.

**Why the naive fix failed.** It encoded only `<` and `>`:

- the heading was safe, but the script still got the raw quote;
- every fix that rewrites characters has to know every context the value will reach;
- a missed context is a vulnerability, which is why output encoding belongs where the value is
  written, in the encoder for that context.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Encode output for the context it is written into: HTML body, attribute, JavaScript string, URL.
  Prefer APIs that do it for you (an escaping template tag, `textContent`, JSON data blocks).
- Don't build scripts out of user input. Hand data to scripts as JSON.
- A strict Content-Security-Policy limits the damage of a missed spot; it does not make unencoded
  output safe.
- Weakness: [CWE-79: Improper Neutralization of Input During Web Page Generation](https://cwe.mitre.org/data/definitions/79.html).
- Further reading: the [OWASP Cross Site Scripting Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html).
