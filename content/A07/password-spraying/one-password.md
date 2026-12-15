---
id: password-spraying
category: A07
vulnerability: Password spraying
title: One common password against every staff account
target: intranet
entry: sso/login
modes: vulnerable, naive, fixed
order: 20
cwe: CWE-307
severity: 4
severity_reason: One common password opens several staff accounts
guide-3-field: staff
guide-4-field: secret
guide-4-submit: default
guide-8-field: staff
guide-9-field: secret
guide-9-submit: default
guide-1-why: Staff IDs are firstname.lastname, and the public directory lists every name. The attacker's list has fourteen, two of them people who have left.
guide-2-why: One password, `Vinter2021!`, tried once against each staff ID. Only a redirect counts as a hit (`S=Location`). Mattias picked it.
guide-3-why: Mattias's staff ID, in the Victim pane.
guide-4-why: The password the spray found. The directory opens: "Signed in as mattias.holmgren".
guide-5-why: Naive locks an account after five failures. The spray makes one per account, so `failed sign-ins for …: 1 of 5` everywhere, and Mattias is found again.
guide-6-why: Fixed also counts per source, across accounts. The attacker box is cut off after its fifth wrong password, and Mattias is tenth on the list: `0 valid password found`.
guide-7-why: Even his right password is refused from the attacker box: "Too many failed sign-ins from your address."
guide-8-why: Mattias at his own desk, another source.
guide-9-why: He signs in. The limit is on the attacker's address, not on his account, so the spray locked nobody out.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html
source: intranet/src/variants/password-spraying
guide-2-highlight: 1 valid password found
guide-4-highlight: mattias.holmgren
summary-vulnerability: The staff sign-on counts failures only per account, so one password tried once against every account never reaches the limit of five.
summary-exploit: hydra tries `Vinter2021!` once against all 14 staff IDs and finds `mattias.holmgren`; signed in with it, his intranet opens.
summary-fix: Fixed adds a count per source across every account, taken from the connection's address and reserved before the password check.
---

## What

Nordvik's staff sign-on locks an account after five failed sign-ins, so guessing forty passwords for
one person gets nowhere. So the attacker turns the attack around: **one**
likely password, tried once against **every** staff account. With a dozen staff, the odds are
good that somebody picked a season and a year. Mattias in purchasing picked `Vinter2021!`: a
capital, a digit and a symbol, so it passes the password rules.

The staff IDs are no secret: they are firstname.lastname, and the public staff directory lists
every name. One failure per account never comes near a limit of five, so a lock per account never
fires. This is **password spraying**: many accounts, few passwords, and every account stays under
its limit.

## Demo

**1. Vulnerable.** The attacker has turned the directory into a list of staff IDs, one per line:

```attacker-terminal
cat /opt/wordlists/a07-staff.txt | head -n 4
```

Fourteen names in all, two of them people who have left. hydra tries the single password
`Vinter2021!` against each of them, four at a time; a sign-in counts only when the answer is a
redirect (`S=Location`):

```attacker-terminal
hydra -I -t 4 -L /opt/wordlists/a07-staff.txt -p 'Vinter2021!' intranet -s 8080 http-post-form '/v/password-spraying/vulnerable/sso/login:staff=^USER^&secret=^PASS^:S=Location'
```

`login: mattias.holmgren   password: Vinter2021!`. The trace strip shows one
`wrong password` for each of the others and `signed in: mattias.holmgren`. Sign in as Mattias in
the Victim pane. His staff ID:

```victim
mattias.holmgren
```

and the password the spray found for him:

```victim
Vinter2021!
```

The intranet's directory opens, "Signed in as mattias.holmgren" in the top bar.

**2. Naive fix.** Reset the intranet first, then switch to *Naive fix* (press `2`). This mode locks
an account after five failed sign-ins, so guessing forty passwords for Mattias stops at the sixth
(the brute-force lesson shows that lock refusing hydra). The spray never gets near it:

```attacker-terminal
hydra -I -t 4 -L /opt/wordlists/a07-staff.txt -p 'Vinter2021!' intranet -s 8080 http-post-form '/v/password-spraying/naive/sso/login:staff=^USER^&secret=^PASS^:S=Location'
```

Mattias again. The trace shows `failed sign-ins for ingrid.sandberg: 1 of 5`,
`failed sign-ins for gustav.eklund: 1 of 5` and so on: never more than one per account. Mattias's
two fences above sign you in.

**3. Fixed.** Reset the intranet first, then switch to *Fixed* (press `3`) and spray:

```attacker-terminal
hydra -I -t 4 -L /opt/wordlists/a07-staff.txt -p 'Vinter2021!' intranet -s 8080 http-post-form '/v/password-spraying/fixed/sso/login:staff=^USER^&secret=^PASS^:S=Location'
```

`0 valid password found`. The trace shows `failed sign-ins from 10.68.0.20: 5 of 5`, then only
refusals, `sign-in refused (429): mattias.holmgren` among them: the attacker box was cut off after
its fifth wrong password, and Mattias is tenth on the list. Even his right password now gets the
refusal from the attacker box:

```attacker-terminal
curl -s -d staff=mattias.holmgren --data-urlencode 'secret=Vinter2021!' http://intranet:8080/v/password-spraying/fixed/sso/login | grep -o 'Too many failed sign-ins[^<]*'
```

`Too many failed sign-ins from your address. Try again in 15 minutes.` Now Mattias signs in at his
own desk, in the Victim pane:

```victim
mattias.holmgren
```

```victim
Vinter2021!
```

He is in. The limit is on the attacker's address, not on his account, so the spray locked nobody out.

## Why

`vulnerable.php` hands the sign-in a throttle that never refuses anything:

```php
$throttle = fn () => null;
```

- Nothing counts failures, so a list of every staff ID costs one request per name.

The naive fix counts the failures, but only per account:

```php
$account = static fn (string $staff): string => strtolower($staff);
```

- The lock answers the question "how often has someone guessed at *this* account?". A spray asks
  each account once, so the answer is always 1, and the limit of five is never reached.
- Staff IDs are easy to list (the directory, email addresses, LinkedIn), so the attacker knows
  every account to try. The fewer passwords per account, the longer the spray stays under any
  per-account limit: one password a day for each of 1,000 accounts locks none of them.
- Common passwords cluster. Season and year, the company's name, `Welcome1`: with enough accounts,
  somebody always chose one.

## Fix

`fixed.php` keeps the lock per account and adds a second count, per source, across every account.
The source is the connection's address, not a header the client writes:

```php
$source = static fn (Request $req): string => nordvik_client_key($req, false);
```

The source is checked first, and reserved before the password check under one lock, like the account:

```php
if (nordvik_counter_reserve($sources, $source($req), 900, 5) === null) {
    return nordvik_sso_login_page($req, 'Too many failed sign-ins from your address. Try again in 15 minutes.', 429, false);
}
```

A guess at a locked account gets no password check, so the source gets its attempt back:

```php
nordvik_counter_release($sources, $source($req));
```

- **Count per source, across accounts.** Five wrong passwords from one address, for any five staff
  IDs, and that address gets no more checks for 15 minutes. That is what catches a spray: one
  machine failing for many accounts.
- **From the socket.** `false` means `REMOTE_ADDR` only; `X-Forwarded-For` changes nothing. Behind
  your own proxy, take the value the proxy added (the last one), never the first.
- **Behind a proxy, every client is one source.** A limit keyed on the proxy's address can be used to
  lock everyone out: five wrong guesses through the proxy refuse every user behind it. Key on the
  real client address the proxy sets (trusted only from the proxy), and pair it with per-account limits.
- **Source first, and a refusal costs no account anything.** A cut-off source can't go on guessing
  to lock out real staff: its refused guesses are never counted against Mattias. Mattias, from his
  own desk, still signs in.
- **A flood of made-up IDs is expensive now.** The account counter keeps only so many made-up staff
  IDs; past that, a new one is not counted. Telling real accounts from made-up ones that way takes a
  flood of failures, and the source limit stops the flood after five.
- **What a source limit can't do.** An attacker with a thousand addresses gets five guesses from
  each. So the real fix for spraying is the password itself: refuse known and common passwords when
  they are set (a list of breached passwords, plus the company's name and season-and-year), so
  `Vinter2021!` is never chosen. And require a second factor (MFA): then a sprayed password alone
  opens nothing. Watch for many accounts failing at the same time, and tell the owners.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Password spraying tries few passwords against many accounts, so every account stays under a
  per-account lock.
- Count failures per source as well, across accounts, from the connection's address, and check that
  limit before the password.
- Address limits only slow an attacker down: refuse common and breached passwords when they are
  set, and require MFA.
- Weakness: [CWE-307: Improper Restriction of Excessive Authentication Attempts](https://cwe.mitre.org/data/definitions/307.html).
- Further reading: the [OWASP Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)
  and OWASP's [Credential stuffing prevention](https://cheatsheetseries.owasp.org/cheatsheets/Credential_Stuffing_Prevention_Cheat_Sheet.html) cheat sheet, which covers spraying too.
