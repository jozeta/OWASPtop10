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
guide-4-field: secret
guide-4-submit: default
guide-7-field: customer
guide-8-field: secret
guide-8-submit: default
guide-1-why: Anna is the attacker, and a customer too. Her guess at how the reset token is made, as a short script: MD5 of her name and the second the portal answered.
guide-2-why: The script asks for a reset of her own account (`POST …/reset customer=anna.berg`), keeps the `Date` header, reads the token from her mail: `token = md5("anna.berg:<seconds>")  ✓`.
guide-3-why: Her own mailbox at Fjordpost Mail, where that link arrived.
guide-4-why: Her mailbox password. The newest mail, "Reset your Nordvik password": the same 32-hex token the script just matched, the length of an MD5.
guide-5-why: Now Erik's reset. The mail goes to Erik, but the `Date` header comes to Anna: five seconds, five candidate tokens, and one opens "Choose a new password". The script chooses `taken-over-7`.
guide-6-why: Anna signs in as Erik, in the Victim pane.
guide-7-why: Erik's username.
guide-8-why: The password Anna chose through his link: "Welcome back, erik.lund", his invoices. His old password no longer works.
guide-9-why: Naive moves the clock to milliseconds: a thousand candidates in every second. The five-second guess finds nothing: `no match`.
guide-10-why: The sandwich: resets for Anna, Erik and Anna, as fast as they go. Her two tokens give their milliseconds away, and his lies between.
guide-11-why: A handful of candidates (the script prints how many), and one opens his reset page. The attacker chose when to look.
guide-12-why: Fixed draws the token from the operating system's random generator and keeps only its hash. 64 hex characters, no clock in them: `0 candidates`.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html
source: portal/src/variants/predictable-reset-token
summary-vulnerability: The reset token is MD5 of the customer's name and the current second, so anyone who knows the recipe and the time can work it out.
summary-exploit: Anna learns the recipe from her own reset mail, asks for Erik's, tries the seconds around the `Date` header and sets his new password.
summary-fix: Fixed's token is 32 random bytes from `randomBytes`, and the database keeps only its SHA-256.
guide-5-highlight: Your password has been changed.
guide-8-highlight: Welcome back, erik.lund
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

**1. Vulnerable.** Anna is the attacker, and a customer too. Her guess at how the reset token is made,
as a short script on the attacker box:

```attacker-terminal
cat /opt/tools/reset-recipe.py
```

It asks the portal for a reset of her own account (`POST …/reset` with `customer=anna.berg`, what the
"Forgot your password?" form sends), keeps the second from the answer's `Date` header, reads the token
from the link in her mail, and tries MD5 of her name and the seconds around it:

```attacker-terminal
/opt/tools/reset-recipe.py anna.berg vulnerable
```

`portal answered at second …`, the token from the mail, and `token = md5("anna.berg:<seconds>")  ✓`.
The link is in her own mailbox at Fjordpost Mail:

```victim-mail
anna.berg@nordvik.example
```

Her mailbox password:

```victim
lingon-sylt-12
```

The newest mail: "Reset your Nordvik password", and a link that ends in `?token=` and the same 32 hex
characters, the length of an MD5. Now Erik's reset. The mail goes to Erik, but the `Date` header comes
back to Anna: the five seconds around it are five candidates, and the one that opens "Choose a new
password" is Erik's link, which only Erik was sent. The script chooses his new password with it:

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

`no match`. So Anna sandwiches Erik's request between two of her own, as fast as they go:

```attacker-terminal
cat /opt/tools/reset-sandwich.py
```

Each of her tokens is `md5("anna.berg:<milliseconds>")` within a second of its `Date`, so she finds both
milliseconds from her own mail, and Erik's lies strictly between them:

```attacker-terminal
/opt/tools/reset-sandwich.py erik.lund naive taken-over-7
```

A handful of candidates (the script prints how many, and the window), then `token …  → reset page` and
the new password. Erik's three sign-in fences above open his invoices again. More digits of the clock
made the search bigger, not impossible: the attacker controls when the requests around the victim's
happen.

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
