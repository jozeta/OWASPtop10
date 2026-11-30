---
id: predictable-reset-token
category: A07
vulnerability: Predictable password reset token
title: A reset link built from the clock
target: portal
entry: reset
modes: vulnerable, naive, fixed
order: 90
cwe: CWE-640
severity: 5
severity_reason: Builds a valid reset link and takes over any customer's account
guide-1-field: customer
guide-1-submit: default
guide-3-field: secret
guide-3-submit: default
guide-8-field: customer
guide-9-field: secret
guide-9-submit: default
guide-1-why: Anna is the attacker, and a customer too. She asks for a reset link for her own account: "If that customer exists, we have emailed a link."
guide-2-why: Her own mailbox at Fjordpost Mail, her mail provider.
guide-3-why: Her mailbox password. The newest mail holds her reset link: a token of 32 hex characters, the length of an MD5.
guide-4-why: Anna's guess at the recipe, as a script: ask for a reset of her own account, read the token from her mail, and try MD5 of her name and the seconds around the portal's `Date` header.
guide-5-why: `token = md5("anna.berg:<seconds>")  ✓`: the token is her name and the time, nothing secret.
guide-6-why: Now Erik's reset. The mail goes to Erik, but the `Date` header comes to Anna: five seconds, five candidate tokens, and one opens "Choose a new password". The script chooses `taken-over-7`.
guide-7-why: Anna signs in as Erik, in the Victim pane.
guide-8-why: Erik's username.
guide-9-why: The password Anna chose through his link: "Welcome back, erik.lund", his invoices. His old password no longer works.
guide-10-why: Naive moves the clock to milliseconds: a thousand candidates in every second. The five-second guess finds nothing: `no match`.
guide-11-why: So Anna asks for her own reset just before and just after Erik's. Her two tokens give their milliseconds away, and his lies between: a few dozen candidates, and one opens his reset page.
guide-12-why: Fixed draws the token from the operating system's random generator and keeps only its hash. 64 hex characters, no clock in them: `0 candidates`.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html
source: portal/src/variants/predictable-reset-token
---

## What

"Forgot your password?" on the customer portal now emails a link. Whoever opens it may choose a new
password, no questions asked, so the token in that link is as good as the password itself. It only
works if nobody can guess it.

This portal builds the token from the customer's name and the clock. Anna is the attacker here: she
resets her own account, reads her own email, recognises how the token is made, and then asks for a
reset of Erik's account. She never sees Erik's email; she works out his token from the time the
portal answered her.

## Demo

**1. Vulnerable.** Anna asks for a reset link for her own account, in the Victim pane:

```victim
anna.berg
```

"If that customer exists, we have emailed a link." She reads it in her own mailbox at Fjordpost Mail:

```victim-mail
anna.berg@nordvik.example
```

Her mailbox password:

```victim
lingon-sylt-12
```

The newest mail: "Reset your Nordvik password", and a link that ends in `?token=` and 32 hex characters,
the length of an MD5. Anna's guess at how it is made, as a short script on the attacker box:

```attacker-terminal
cat /opt/tools/reset-recipe.py
```

It asks for a reset of her own account, takes the second from the portal's `Date` header, reads the
token from her mail and tries MD5 of her name and the seconds around it:

```attacker-terminal
/opt/tools/reset-recipe.py anna.berg vulnerable
```

`token = md5("anna.berg:<seconds>")  ✓`. Now Erik's reset. The mail goes to Erik, but the `Date` header
comes back to Anna: the five seconds around it are five candidates, and the one that opens "Choose a
new password" is Erik's link, which only Erik was sent. The script chooses his new password with it:

```attacker-terminal
/opt/tools/reset-guess.py erik.lund vulnerable taken-over-7
```

`seconds …: token …  → reset page`, then `new password taken-over-7: Your password has been changed.`.
Sign in as Erik in the Victim pane:

```victim-link
login
```

```victim
erik.lund
```

```victim
taken-over-7
```

"Welcome back, erik.lund". His old password no longer works, and every session he had was ended.

**2. Naive fix.** Reset the customer portal first (Erik gets his password back, and the mailboxes are
emptied), then switch to *Naive fix* (press `2`). The developer moved to milliseconds: a thousand
candidates in every second. The five-second guess:

```attacker-terminal
/opt/tools/reset-guess.py erik.lund naive taken-over-7
```

`no match`. So Anna sandwiches Erik's request between two of her own, as fast as they go. Each of her
tokens is `md5("anna.berg:<milliseconds>")` within a second of its `Date`, so she finds both
milliseconds from her own mail, and Erik's lies strictly between them:

```attacker-terminal
/opt/tools/reset-sandwich.py erik.lund naive taken-over-7
```

A few dozen candidates (`37 candidates`, say), then `token …  → reset page` and the new password.
Erik's three sign-in fences above open his invoices again. More digits of the clock made the search
bigger, not impossible: the attacker controls when the requests around the victim's happen.

**3. Fixed.** Reset the customer portal first, then switch to *Fixed* (press `3`). The same sandwich:

```attacker-terminal
/opt/tools/reset-sandwich.py erik.lund fixed taken-over-7
```

`0 candidates`: Anna's tokens are 64 hex characters now, with no clock in them, so no millisecond makes
them and there is nothing to put between them. Erik's password is still his own.

## Why

`vulnerable.ts` makes the token from things the attacker knows:

```ts
issue: (u) => createHash("md5").update(`${u}:${Math.floor(Date.now() / 1000)}`).digest("hex"),
```

- The username is public, and the time is in the server's own `Date` header, to the second. MD5 is
  not a secret either: it is a fixed function anyone can run. A hash of guessable inputs is exactly
  as guessable as the inputs, here five values.
- Anna does not need to break anything. Her own reset email shows her the shape (32 hex characters),
  and one guess at the recipe confirms it.

The naive fix adds precision:

```ts
issue: (u) => createHash("md5").update(`${u}:${Date.now()}`).digest("hex"),
```

- A thousand values per second instead of one, but the attacker chooses when to look. Two requests
  of her own, just before and just after the victim's, pin the victim's millisecond to the gap between
  them, which she can measure exactly because her own tokens give their milliseconds away.
- The token is also stored as it is, so anyone who can read `reset_tokens` (a backup, a SQL injection)
  can use every live link.

## Fix

`fixed.ts` takes the token from the operating system's random number generator and keeps only its
hash:

```ts
issue: () => randomBytes(32).toString("hex"),
store: sha256,
find: sha256,
```

- **Random, not derived.** 32 bytes from a cryptographically secure generator (`randomBytes`,
  `secrets.token_urlsafe(32)` in Python, `SecureRandom` in Java): 256 bits that no clock, name or
  counter predicts. `Math.random()`, a UUIDv1 (a timestamp and a MAC address) or a hash of the time
  make the same mistake as the code above; only the search gets bigger.
- **Store a hash.** The link carries the token, the database only its SHA-256, so a leaked table
  holds no usable links. The lookup goes by that hash, so how long a lookup takes tells an attacker
  nothing about the token itself.
- **Single use, short life.** A link works once (`used_at` is set in the same statement that checks
  it) and for 15 minutes. A used, expired or made-up token gets the same "This link is not valid or
  has expired." page, and the reset form gives the same answer whether or not the customer exists.
- **After the change,** every other link of the customer is used up too, every session of the
  customer is ended, and the link page sends no `Referer` (`Referrer-Policy: no-referrer`), so the
  token in its address doesn't leak to anything it loads.
- **Limit the requests.** Every mode allows at most three live links per customer in 15 minutes
  (counted in the `INSERT` itself, with the same answer past the cap), so nobody can fill a mailbox
  or ask for links in bulk. That doesn't stop the sandwich, which needs only two links of Anna's and
  one of Erik's; a real app also limits requests per source. If you run a part again, reset the
  customer portal first, or the cap swallows the new links.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A reset token is a password for the account: it has to be as unguessable as a strong one.
- Anything built from the time, the username or a counter can be searched, however it is hashed;
  the attacker's own tokens and the server's `Date` header narrow the search.
- Use 32 random bytes from a secure generator, store only a hash, use it once (and end the customer's other links with it), let it expire, and
  limit how often an account can ask.
- Weakness: [CWE-640: Weak Password Recovery Mechanism for Forgotten Password](https://cwe.mitre.org/data/definitions/640.html),
  with [CWE-330: Use of Insufficiently Random Values](https://cwe.mitre.org/data/definitions/330.html).
- Further reading: the [OWASP Forgot Password Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html),
  "URL Tokens".
