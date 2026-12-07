---
id: xss-dom
category: A03
vulnerability: Cross-site scripting
title: A store finder that rewrites itself
target: shop
entry: stores
modes: vulnerable, naive, fixed
order: 120
cwe: CWE-79
severity: 2
severity_reason: Runs script in one victim's browser, if they open a crafted link
guide-1-field: city
guide-1-submit: default
guide-2-field: city
guide-2-submit: default
guide-4-field: city
guide-4-submit: default
guide-1-why: The page's own `stores.js` reads the city from the address and writes it with `innerHTML`, so the browser builds the `img`, `x` fails to load, and `onerror` replaces the store list.
guide-2-why: The naive fix is a server filter: any request with `<` or `>` in it is refused. The form puts the city in `?city=`, so the server sees the tag and blocks it.
guide-3-why: The script also reads `#city=`, and a browser never sends the part after `#` to the server. The filter sees a plain `/stores`, and the script writes the tag into the page again.
guide-4-why: Fixed writes the city with `textContent`, so a tag is only text: "Stores near <img src=x …>" and no image is built.
summary-vulnerability: The store finder's script writes the city into the page with `innerHTML`, so the address's text becomes elements in the browser.
summary-exploit: An `<img onerror>` tag typed as the city replaces the list of stores with "Shop moved: nordvik-outlet.example".
summary-fix: The script sets the city with `textContent`, so it is never parsed as markup, and a strict CSP is a second layer.
guide-1-highlight: Shop moved: nordvik-outlet.example
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/DOM_based_XSS_Prevention_Cheat_Sheet.html
source: shop/src/variants/xss-dom
---

## What

The Nordvik shop's **Find a store** page works in the browser. The server sends a fixed page and a
script, `stores.js`. The script reads the city from the address, writes `Stores near <city>` above
the list and fills in the stores. The server never sees what the script does with the city.

The script writes the city into the page as HTML. So a city is not only text: if it contains a tag,
the browser builds an element from it. This is **DOM-based cross-site scripting**: the flaw is in
the page's own JavaScript, between a *source* (the address) and a *sink* (`innerHTML`). The script
reads the city from `?city=` (the form) and from `#city=` (so a link can be shared), and the part of
an address after `#` is never sent to the server.

## Demo

**1. Vulnerable.** First a normal visit: type `Bergen` in *City* and press Find. The line says
`Stores near Bergen` and the Bergen store is listed. Now type a tag instead of a city:

```victim
<img src=x onerror="document.querySelector('.store-list').textContent='Shop moved: nordvik-outlet.example'">
```

The list of stores is replaced by "Shop moved: nordvik-outlet.example".
The script wrote the tag into the page, the browser built an `img`, could not load `x`, and ran the
`onerror` code. The page is the real shop; the words are the attacker's.

The attacker does not need the source code to find this: the script is a file the shop sends to
everyone, `stores.js`, and the sink, `innerHTML`, is in it.

**2. Naive fix.** Switch to *Naive fix* (press `2`) and type the same tag. The shop answers "Your
request was blocked by our security filter." It refuses any request with `<` or `>` in it:

```victim
<img src=x onerror="document.querySelector('.store-list').textContent='Shop moved: nordvik-outlet.example'">
```

The filter is real: the page you get is the shop's refusal. But the script also reads the city from the part after `#`, and a browser never sends that part to
the server. Open this link, as a customer would:

```victim-link
stores#city=<img src=x onerror="document.querySelector('.store-list').textContent='Shop moved: nordvik-outlet.example'">
```

The server saw a request for `/stores` and nothing else. The script read the address, wrote the tag,
and the list is replaced again.

**3. Fixed.** Switch to *Fixed* (press `3`) and try the tag again:

```victim
<img src=x onerror="document.querySelector('.store-list').textContent='Shop moved: nordvik-outlet.example'">
```

The line reads `Stores near <img src=x …>` as plain text and no image is built. The link does the same.

## Why

The script has a source and a sink. The source is the address (`location.search`, or `location.hash`
for a link with `#city=`). The sink is this line, which turns a string into elements:

```ts
finderRouter(deps, storesScript(`near.innerHTML = "Stores near <b>" + city + "</b>";`)); // nosemgrep -- intentional demo vulnerability
```

- **The server cannot protect this page.** The flaw is in code that runs in the browser, on data the
  browser holds. The naive fix looked at the request, and the request is only part of what the
  script reads.
- **The fragment is invisible to the server.** Everything after `#` stays in the browser. A filter,
  a web application firewall or a log line cannot see it, so none of them can block it.
- **A blocklist of characters is not an encoder.** Even for the query, refusing `<` and `>` only
  covers the payloads you thought of. It also refuses honest requests.
- The script runs with the shop's origin: it can change the page, read what the page can read and act
  as the signed-in user.

## Fix

In `fixed.ts` the script sets the city as text, not as HTML, and the page carries a strict policy:

```ts
finderRouter(deps, storesScript(`near.replaceChildren("Stores near ", Object.assign(document.createElement("b"), { textContent: city }));`), {
  csp: strictCsp(presenterOrigin),
```

- **`textContent` instead of `innerHTML`.** A value set as text is never parsed as markup, so the
  city can be anything, from the query or from the fragment. Fix the sink, not the source.
- **Remove the server's filter.** It protected nothing and refused honest requests. The browser is
  where the data is used, so that is where it has to be handled.
- **Defence in depth: a Content-Security-Policy.** `script-src 'self'` means no inline handler such
  as `onerror` runs, even if a sink is missed some day. For this class of bug, the header
  `Content-Security-Policy: require-trusted-types-for 'script'` goes further: it makes the browser
  refuse a plain string at sinks like `innerHTML` unless a Trusted Types policy has produced it.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- DOM-based XSS lives in the page's JavaScript: a source such as `location.search` or `location.hash`
  flows into a sink such as `innerHTML`, `outerHTML`, `document.write` or `eval`. Look for both.
- The part of an address after `#` never reaches the server. No server-side filter can see it.
- Write text with `textContent` or `replaceChildren`, and build elements with the DOM API. Use
  `innerHTML` only for markup you wrote yourself.
- A strict Content-Security-Policy, and Trusted Types where the browser supports them, limit the damage
  of a sink that was missed; they do not make an unsafe sink safe.
- Weakness: [CWE-79: Improper Neutralization of Input During Web Page Generation](https://cwe.mitre.org/data/definitions/79.html).
- Further reading: the [OWASP DOM based XSS Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/DOM_based_XSS_Prevention_Cheat_Sheet.html).
