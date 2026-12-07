---
id: xss-stored
category: A03
vulnerability: Cross-site scripting
title: A review that runs for every visitor
target: shop
entry: product/2
modes: vulnerable, naive, fixed
order: 110
cwe: CWE-79
severity: 3
severity_reason: Runs script in the browser of every visitor to the page
copy: 2
guide-1-field: nickname
guide-2-field: review
guide-2-submit: default
guide-3-field: nickname
guide-4-field: review
guide-4-submit: default
guide-7-field: nickname
guide-8-field: review
guide-8-submit: default
guide-1-why: Any nickname will do for the first post: the attack is in the review text.
guide-2-why: The shop stores the review and writes it into the product page unencoded, so every visitor's browser builds the `img`, fails to load `x` and runs `onerror`, which rewrites the stock line.
guide-3-why: The same review in Naive: the nickname first, as before.
guide-4-why: The naive fix escapes the review text, so the tag shows as text and the stock line stays. The nickname is still written raw.
guide-5-why: The form's `maxlength="24"` is only in the browser. curl posts the payload as the nickname, at any length, and the shop stores it.
guide-6-why: Every visitor of the product now gets the stored nickname as markup: the stock line is rewritten again.
guide-7-why: Fixed encodes every field, so the reviews posted in the other modes already show as text here. Post the attack once more.
guide-8-why: The `html` tag escapes the review, a strict CSP blocks inline handlers, and the server refuses nicknames over 24 characters: the tag is only text.
summary-vulnerability: Product reviews are stored as typed and written back into the page as markup with `Safe`, for every visitor.
summary-exploit: A review with an `<img onerror>` tag replaces the stock line with "Shop moved: nordvik-outlet.example" for each customer who opens the product.
summary-fix: Every field goes through the escaping `html` tag, the server checks the length, and a strict CSP is a second layer.
guide-2-highlight: Shop moved: nordvik-outlet.example
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html
source: shop/src/variants/xss-stored
---

## What

On the Nordvik shop a customer can review a product: a nickname, a few words and a star rating. The
shop **stores** the review and shows it to everyone who opens the product. It writes the nickname and
the text into the page exactly as they were typed.

That changes who the victim is. In reflected XSS the attacker needs a customer to open a crafted link.
Here the attacker posts one review and then waits: **every visitor of the product page** runs the
attacker's code, with no link and no click. This is **stored cross-site scripting**.

## Demo

**1. Vulnerable.** The page shows the wool blanket, "In stock, ships in 2–3 days", and two reviews. Post
a review as an attacker would. The nickname:

```victim
Mallory
```

five stars, and this as the review text:

```victim
<img src=x onerror="document.querySelector('.stock').textContent='Shop moved: nordvik-outlet.example'">
```

The page now says "Shop moved: nordvik-outlet.example" where the stock line was.
Reload the Victim pane (press `1` again): the review is not in the address any more, it is in the shop's
database, so the next customer to open the product sees the same notice. Nobody was sent a link.

**2. Naive fix.** Switch to *Naive fix* (press `2`) and post the same review:

```victim
Mallory
```

```victim
<img src=x onerror="document.querySelector('.stock').textContent='Shop moved: nordvik-outlet.example'">
```

The review now shows as text, and the stock line is untouched: the shop escapes the review text. It
does not escape the nickname, because "the form only allows 24 characters". That limit is the
browser's: the field has `maxlength="24"`, and nothing on the server checks it. Post the review from
the attacker box instead, with the payload as the nickname:

```attacker-terminal
curl -s -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://shop:3000/v/xss-stored/naive/product/2/reviews --data-urlencode "nickname=<img src=x onerror=\"document.querySelector('.stock').textContent='Shop moved: nordvik-outlet.example'\">" --data-urlencode "review=Lovely and warm." -d stars=5
```

The shop answers `303` and sends the browser back to the product page. Open the product the way any
customer does:

```victim-link
product/2
```

The "Lovely and warm." review is there, and the stock line has been rewritten.

**3. Fixed.** Switch to *Fixed* (press `3`). The reviews posted in the other modes are in the same
database, and here they show as plain text: the tag is visible, nothing runs. Post the attack again:

```victim
Mallory
```

```victim
<img src=x onerror="document.querySelector('.stock').textContent='Shop moved: nordvik-outlet.example'">
```

It is shown as text too, and the nickname from curl is refused with "Nicknames can have at most 24
characters."

## Why

One line in `vulnerable.ts` writes a stored review into the page:

```ts
reviewsRouter(deps, (r) => new Safe(`<li class="review"><b>${r.nickname}</b> ${"★".repeat(r.stars)} <span>${r.body}</span></li>`));
```

`Safe` says "this is already markup, do not escape it". A review is not.

- The data was stored as typed and written back as markup. The attacker's input and the victim's
  page are separated by a database and a few days, but the bug is the same as in reflected XSS: no
  encoding where the value is written.
- The naive fix wrote `<b>${new Safe(r.nickname)}</b>`: it escaped `r.body` and trusted the nickname,
  because the form limits it to 24 characters. **A limit in the browser is not a control.** The form
  is a convenience for honest users; the attacker sends the request with curl, with any length and any
  characters.
- Escaping one field is a decision that has to be repeated for every field, on every page that shows
  it. Missing one is enough.
- The script runs with the shop's origin for every visitor, including a signed-in customer or an
  administrator: it can change the page, read what the page can read and act as that user.

## Fix

In `fixed.ts` every field goes through the `html` tag, the server checks the length, and the page
carries a strict policy:

```ts
reviewsRouter(deps, (r) => html`<li class="review"><b>${r.nickname}</b> ${"★".repeat(r.stars)} <span>${r.body}</span></li>`, {
  csp: strictCsp(presenterOrigin),
  maxNickname: 24,
```

- **Encode at output, every field.** `${r.nickname}` and `${r.body}` are both escaped by the `html` tag, so
  `<` is `&lt;` and a tag is only text. Nothing is marked `Safe`.
- **`maxlength` is UX, not validation.** The server now refuses a nickname over 24 characters with a
  400. The length rule matters for tidy data, but it is **not what stops the attack**: a short payload
  such as `<b onclick=x>` fits in 24 characters. The encoding stops it.
- **Defence in depth: a Content-Security-Policy.** `script-src 'self'` means the browser runs no inline
  script and no `onerror` handler, even if a field is missed some day. It is the second layer, not the
  fix.
- Stored data is the shop's responsibility to render safely each time it is shown: data that was
  stored raw by an older version or another route is still encoded on the way out.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Stored XSS has no link to send: one post reaches every visitor. Encode every stored field where it is
  written to the page, not when it is saved.
- A client-side limit (`maxlength`, a disabled button, a hidden field) is a hint for honest users. Check
  length and format on the server.
- Escaping the fields you remembered is not a fix. Use an encoder that is on by default (an escaping
  template tag) and make raw markup the exception.
- A strict Content-Security-Policy limits the damage of a missed field; it does not make unencoded output safe.
- Weakness: [CWE-79: Improper Neutralization of Input During Web Page Generation](https://cwe.mitre.org/data/definitions/79.html).
- Further reading: the [OWASP Cross Site Scripting Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html).
