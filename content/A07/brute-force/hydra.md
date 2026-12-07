---
id: brute-force-hydra
category: A07
vulnerability: Brute force
title: Guessing a staff password with hydra
target: intranet
entry: sso/login
modes: vulnerable, naive, fixed
order: 10
cwe: CWE-307
severity: 3
severity_reason: Guesses one staff member's password; noisy
guide-2-field: staff
guide-3-field: secret
guide-3-submit: default
guide-8-field: staff
guide-9-field: secret
guide-9-submit: default
guide-1-why: hydra posts the sign-in form once per password in a 40-word list. Only a redirect counts as a hit (`S=Location`), and nothing on the server slows it down.
guide-2-why: Linnea's staff ID, firstname.lastname like everyone's.
guide-3-why: The password hydra found. The intranet's directory opens as Linnea, with every staff tool she can use.
guide-4-why: Naive counts failed sign-ins per client address. The same hydra run: from the sixth guess on, 429 and `0 valid password found`.
guide-5-why: The catch: the address comes from `X-Forwarded-For`, a header the client writes. Here are three of the 40 made-up addresses.
guide-6-why: ffuf pairs password n with address n, so every guess comes from somebody new. One answer redirects: Kanelbulle1.
guide-7-why: Fixed counts per account, wherever the guesses come from. The forged addresses change nothing: after five failures Linnea's account is locked, and ffuf finds no redirect.
guide-8-why: Linnea herself tries to sign in, with her real password.
guide-9-why: The right password is refused too: "This account is locked for 15 minutes". A lock checked after the password would leak which guess was right.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html
source: intranet/src/variants/brute-force-hydra
summary-vulnerability: The staff sign-in checks the password and nothing else: nothing limits how many guesses anyone may make.
summary-exploit: hydra tries a 40-word list against `linnea.forsberg` and finds `Kanelbulle1` in seconds; signed in with it, her intranet opens.
summary-fix: Fixed counts failures per staff ID, reserved before the password is checked, and locks the account for 15 minutes after five.
guide-1-highlight: 1 valid password found
guide-3-highlight: linnea.forsberg
---

## What

Nordvik's staff intranet has a new **single sign-on**, so staff can sign in from home: a staff ID
such as `linnea.forsberg` and a password. Linnea from IT chose `Kanelbulle1`: a word, a capital and
a digit, so it passes the password rules. It is also in every list of common passwords.

The sign-in checks the password and nothing else. A wrong guess costs the attacker one request and
the answer "Wrong staff ID or password."; the next guess can follow at once. So a tool such as
**hydra** can try a whole list of passwords against one staff ID, as fast as the server answers.
This is a **brute-force** (or dictionary) attack, and the flaw is not the password check: it is that
nothing limits how many times anyone may try.

## Demo

**1. Vulnerable.** hydra posts the sign-in form once per password in a 40-word list, four at a
time. A guess counts as found only when the answer is a redirect (`S=Location`), which is what a
successful sign-in sends:

```attacker-terminal
hydra -I -t 4 -l linnea.forsberg -P /opt/wordlists/a07-passwords.txt intranet -s 8080 http-post-form '/v/brute-force-hydra/vulnerable/sso/login:staff=^USER^&secret=^PASS^:S=Location'
```

After a few seconds: `login: linnea.forsberg   password: Kanelbulle1`. The trace strip shows every
`wrong password: linnea.forsberg`, then `signed in: linnea.forsberg`. Now sign in as Linnea in the
Victim pane. Her staff ID:

```victim
linnea.forsberg
```

and the password hydra found:

```victim
Kanelbulle1
```

The intranet's directory opens, "Signed in as linnea.forsberg" in the top bar: from here, every
staff tool she can use.

**2. Naive fix.** Reset the intranet first (the counters of the last part stay otherwise), then
switch to *Naive fix* (press `2`). The developer counts failed sign-ins per client address. The same
hydra run:

```attacker-terminal
hydra -I -t 4 -l linnea.forsberg -P /opt/wordlists/a07-passwords.txt intranet -s 8080 http-post-form '/v/brute-force-hydra/naive/sso/login:staff=^USER^&secret=^PASS^:S=Location'
```

`0 valid password found`. From the sixth guess on, the answer is "Too many failed sign-ins from your
address. Try again in 15 minutes." with status 429, and the trace shows
`sign-in refused (429): linnea.forsberg`. But the address comes from the `X-Forwarded-For` header,
"because we're behind a proxy", and the client writes that header itself. The attacker has a list of
40 made-up addresses:

```attacker-terminal
head -3 /opt/wordlists/a07-forwarded.txt
```

`ffuf`'s pitchfork mode pairs line *n* of the password list with line *n* of the address list, sends
each address as `X-Forwarded-For`, and shows only the answer that redirects:

```attacker-terminal
ffuf -s -t 4 -mode pitchfork -w /opt/wordlists/a07-passwords.txt:PASS -w /opt/wordlists/a07-forwarded.txt:IP -u http://intranet:8080/v/brute-force-hydra/naive/sso/login -X POST -H 'Content-Type: application/x-www-form-urlencoded' -H 'X-Forwarded-For: IP' -d 'staff=linnea.forsberg&secret=PASS' -mc 303
```

One line comes back, with `Kanelbulle1` in it. The trace shows `failed sign-ins from 203.0.113.1: 1 of 5`,
`… 203.0.113.2: 1 of 5`, and so on: every guess is somebody new. Linnea's two fences above sign you
in again.

**3. Fixed.** Reset the intranet first, then switch to *Fixed* (press `3`). The count is per account
now, so the forged addresses make no difference:

```attacker-terminal
ffuf -s -t 4 -mode pitchfork -w /opt/wordlists/a07-passwords.txt:PASS -w /opt/wordlists/a07-forwarded.txt:IP -u http://intranet:8080/v/brute-force-hydra/fixed/sso/login -X POST -H 'Content-Type: application/x-www-form-urlencoded' -H 'X-Forwarded-For: IP' -d 'staff=linnea.forsberg&secret=PASS' -mc 303
```

It prints nothing. The trace shows `failed sign-ins for linnea.forsberg: 5 of 5`, then only
`sign-in refused (429): linnea.forsberg`: `Kanelbulle1` is guess 23, and it never reached the
password check. Now Linnea signs in herself, in the Victim pane:

```victim
linnea.forsberg
```

```victim
Kanelbulle1
```

"This account is locked for 15 minutes after too many failed sign-ins.": her right password is
refused too. Reset the intranet to unlock it.

## Why

`vulnerable.php` hands the sign-in a throttle that never refuses anything:

```php
$throttle = fn () => null;
```

- The password check itself is fine: bcrypt, the same work for a staff ID that doesn't exist. But
  a correct check that can be asked a million times is a guessing machine. A 40-word list takes
  seconds; a list of the 10,000 most common passwords takes minutes.
- Nothing remembers a failure, so the 40th wrong guess is answered like the first.

The naive fix counts failures, but per address, and takes the address from the request:

```php
$client = static fn (Request $req): string => nordvik_client_key($req, true);
```

- `true` means "trust `X-Forwarded-For`": the first value of a header that any client can set. The
  proxy in front of the intranet adds the real address at the end of that header; it does not remove
  what the client put at the start.
- Even with the real address, a per-address limit only slows down one machine. An attacker with a
  few hundred addresses (a botnet, a cloud account) gets five guesses from each.
- The limit protects the server from one noisy client. It does not protect Linnea's account, which is
  what is being attacked.

## Fix

`fixed.php` counts the failures per account, the staff ID the guesses are aimed at, wherever they
come from:

```php
$account = static fn (string $staff): string => strtolower($staff);
```

and reserves the attempt before the password is checked, refusing once there are five in 15 minutes:

```php
$throttle = static fn (Request $req, string $staff): ?Response => nordvik_counter_reserve($scope, $account($staff), 900, 5) === null
    ? nordvik_sso_login_page($req, 'This account is locked for 15 minutes after too many failed sign-ins.', 429, false)
    : null;
```

The right password gives the attempt back, so a sign-in never counts as a failure:

```php
$passed = static fn (Request $req, string $staff) => nordvik_counter_release($scope, $account($staff));
```

- **Limit per account.** Five wrong guesses for `linnea.forsberg` lock that account, from one
  address or from forty. The ID is lowercased, so `Linnea.Forsberg` is the same account.
- **Check the limit before the password.** A locked account refuses the right password too:
  otherwise the attacker would simply keep guessing and wait for the one answer that is different.
- **Check and count in one step.** Reading the count, checking the password and only then adding the
  failure is a race: forty guesses sent at once all read "0 failures" and all get a password check.
  `nordvik_counter_reserve` checks the count and records the attempt under one file lock, before
  the slow bcrypt check, so at most five guesses are ever checked.
- **The same page whether or not the account exists.** A made-up staff ID locks the same way, with
  the same page. There is a limit to this: the counter keeps at most 500 made-up IDs per 15 minutes
  (it has to stay small), while the twelve real staff are always counted. After a flood of 500
  made-up IDs, a further unknown ID is no longer counted: it gets "Wrong staff ID or password."
  however often it is tried, while a real account still locks after five. An attacker can probe that
  at about six requests per candidate ID, and locks the real account doing so. No counter of bounded
  size can make unknown IDs behave exactly like real ones; what makes the flood expensive is a limit
  per source.
- **Advice beyond this fix: limit per source as well, from the socket only.** `fixed.php` limits per
  account only; the next lesson, password spraying, adds the limit per source. A second, looser limit
  per address (in a counter of its own) catches one machine trying many accounts or flooding the
  counter with made-up IDs. Take the address from the connection
  (`REMOTE_ADDR`), or from `X-Forwarded-For` only when the request came from your own proxy, and
  then the value your proxy added (the last one), never the first.
- **What it costs.** A hard lockout is a denial of service for Linnea: anyone who knows her staff ID
  can lock her out every 15 minutes. Prefer a delay that grows with each failure, tell the owner of
  the account ("someone tried to sign in to your account 40 times"), and require a second factor:
  then a guessed password alone is not enough. And refuse passwords from lists of known and common
  ones when they are set, so `Kanelbulle1` is never chosen.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A password check that can be asked without limit is a guessing machine: limit failed sign-ins per
  account, and check and count the attempt in one step, before the password.
- Count per source too, but take the address from the connection; trust a proxy's header only from
  the proxy, and only the value it added.
- A lockout is a denial of service for the account's owner: prefer growing delays, notify the owner,
  require MFA and refuse common passwords.
- Weakness: [CWE-307: Improper Restriction of Excessive Authentication Attempts](https://cwe.mitre.org/data/definitions/307.html).
- Further reading: the [OWASP Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)
  and OWASP's [Credential stuffing prevention](https://cheatsheetseries.owasp.org/cheatsheets/Credential_Stuffing_Prevention_Cheat_Sheet.html) cheat sheet.
