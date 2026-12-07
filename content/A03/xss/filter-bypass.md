---
id: xss-filter-bypass
category: A03
vulnerability: Cross-site scripting
title: A gift card message the filter lets through
target: shop
entry: giftcard
modes: vulnerable, naive, fixed
order: 150
cwe: CWE-79
severity: 2
severity_reason: Runs script for one recipient, past a filter
copy: 2
guide-1-field: to
guide-2-field: note
guide-2-submit: default
guide-3-field: to
guide-4-field: note
guide-4-submit: default
guide-5-field: to
guide-6-field: note
guide-6-submit: default
guide-7-field: to
guide-8-field: note
guide-8-submit: default
guide-9-field: to
guide-10-field: note
guide-10-submit: default
guide-1-why: The card is for Anna: the recipient is always escaped, so the attack goes in the message.
guide-2-why: The filter deletes `<script>` tags and keeps the rest as HTML. The tags are gone, their text is left, and nothing runs.
guide-3-why: The same recipient again: only the message changes.
guide-4-why: An `img` that fails to load runs its `onerror`, and the filter only looked for `<script>`: the handler rewrites the recipient line.
guide-5-why: The same card in Naive: Anna again.
guide-6-why: The naive filter also refuses `on…=` after whitespace, so the shop answers "Your message contains HTML we don't allow."
guide-7-why: And Anna once more, for the bypass.
guide-8-why: An HTML parser accepts `/` where a person writes a space: `<svg/onload=…>` has no whitespace before `onload`, so the pattern never matches and the handler runs.
guide-9-why: The same card in Fixed.
guide-10-why: Fixed escapes the whole message, then turns back only `<b>`, `<i>` and their closing tags, so the `svg` is only text and nothing runs.
summary-vulnerability: The gift card designer deletes `<script>` tags, then writes the rest of the message into the page as markup with `Safe`.
summary-exploit: An `<img onerror>` message passes the filter and rewrites the recipient line to "Shop moved: nordvik-outlet.example".
summary-fix: The message is fully encoded, and only `<b>` and `<i>` without attributes are allowed back, under a strict CSP.
guide-4-highlight: Shop moved: nordvik-outlet.example
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html
source: shop/src/variants/xss-filter-bypass
---

## What

Nordvik's gift card designer previews a card as you type it: who it is for, a message and an amount.
Customers like a little formatting, so the message may contain `<b>` and `<i>`: `<b>Grattis</b> på
födelsedagen!` shows a bold *Grattis*. The developer wants those two tags to work and nothing else to,
so the shop **filters** the message instead of encoding it: it looks for the dangerous HTML and takes it
out.

A filter is a list of things the developer thought of. The attacker only needs one thing that is not on
the list. This is cross-site scripting that gets past **a blocklist**, and each fix on the way shows a
blocklist growing and still missing.

## Demo

The designer takes `to`, `note` and `amount` in the address, so a card is also a link. Put each payload
in the **Message** field (any recipient, any amount) and press Preview.

**1. Vulnerable.** The filter deletes `<script>` tags. Try the obvious attack first. The card is for:

```victim
Anna
```

and its message:

```victim
<script>document.title='x'</script>Hej
```

The card says `document.title='x'Hej`: the tags are gone and nothing ran. The filter works, against
this. But `<script>` is only one way to run code. An image that fails to load runs its `onerror`. For Anna again:

```victim
Anna
```

with this message:

```victim
<img src=x onerror="document.querySelector('.gift-to').textContent='Shop moved: nordvik-outlet.example'">
```

The recipient line now reads "Shop moved: nordvik-outlet.example". The filter looked for
`<script>`, and this has none.

**2. Naive fix.** Switch to *Naive fix* (press `2`) and send the image again, for Anna:

```victim
Anna
```

```victim
<img src=x onerror="document.querySelector('.gift-to').textContent='Shop moved: nordvik-outlet.example'">
```

The shop now also refuses a message that has an `on…=` attribute after whitespace, and answers "Your
message contains HTML we don't allow." The filter grew a second entry. But an HTML parser accepts `/`
where a person writes a space. For Anna:

```victim
Anna
```

with this message:

```victim
<svg/onload="document.querySelector('.gift-to').textContent='Shop moved: nordvik-outlet.example'">
```

There is no whitespace before `onload`, so the filter's pattern never matched, and the notice is back
(`onload` runs once the `<svg>` has been parsed, after the recipient line).

**3. Fixed.** Switch to *Fixed* (press `3`) and send the bypass again, for Anna:

```victim
Anna
```

```victim
<svg/onload="document.querySelector('.gift-to').textContent='Shop moved: nordvik-outlet.example'">
```

It shows up as text, and so does every other payload. `<b>Grattis</b> på födelsedagen!` is still bold.

## Why

`vulnerable.ts` removes `<script>` tags and writes everything else into the page as HTML:

```ts
giftcardRouter(deps, (note) => new Safe(note.replace(/<\/?script\b[^>]*>/gi, "")));
```

- `new Safe(…)` says "this is already HTML". What is left after the replace is still the writer's
  markup, and `<img onerror>` is as good as `<script>`.
- The naive mode adds one more pattern, and the result still is the writer's markup:

```text
/\son[a-z]+\s*=/i.test(note) ? "refused" : new Safe(note.replace(/<\/?script\b[^>]*>/gi, ""))
```

  It needs whitespace before `on…=`. HTML does not: `<svg/onload=…>` splits the tag name and the
  attribute with `/`.
- A blocklist has to know every way to run code, and the browser knows more than the developer does.
  Beyond `/`, the usual misses are a newline or a tab as the separator, `javascript:` hidden in an
  entity (`&#106;avascript:`), elements with their own events (`<details open ontoggle=…>`), mixed case
  against a pattern without `/i`, and nesting: `<scr<script>ipt>` becomes `<script>` once the inner
  one is removed.

## Fix

`fixed.ts` turns the question round. It encodes **everything**, so no message can make an element, and
then allows back exactly four tags that carry no attributes:

```ts
giftcardRouter(deps, (note) => new Safe(escapeHtml(note).replace(/&lt;(\/?)(b|i)&gt;/g, "<$1$2>")), strictCsp(presenterOrigin));
```

- **Encode, then allow.** After `escapeHtml` there is no `<` in the message. The one `replace` turns
  `&lt;b&gt;`, `&lt;/b&gt;`, `&lt;i&gt;` and `&lt;/i&gt;` back into tags, nothing else, and `<b onclick=…>`
  does not match because it has an attribute.
- **An allowlist says what is fine; a blocklist says what the developer remembered.** The attacker only
  has to be on the other side of the list.
- **For real rich text** (links, lists, images) do not write the allowlist yourself: use a maintained
  sanitizer such as DOMPurify (in the browser) or sanitize-html (on the server) with a short list of
  tags and attributes.
- **A strict Content-Security-Policy** (`strictCsp`) is the second layer: no inline script or handler
  runs, and nothing can be sent to another origin, even if a tag got through.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A filter that removes known-bad input fails on the first thing nobody thought of: `<script>` is not
  the only way to run code, and `on…=` after a space is not the only way to write an event handler.
- Do not clean markup by deleting. Encode everything, then allow a few exact tags back, or use a
  sanitizer built for the job.
- Each fix made the filter longer and the page no safer. That is the sign of a blocklist.
- Weakness: [CWE-79: Improper Neutralization of Input During Web Page Generation](https://cwe.mitre.org/data/definitions/79.html).
- Further reading: the [OWASP Cross Site Scripting Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html).
