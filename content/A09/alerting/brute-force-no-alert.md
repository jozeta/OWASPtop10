---
id: brute-force-no-alert
category: A09
vulnerability: Missing alerting
title: A brute force nobody is told about
target: intranet
entry: sso/login
modes: vulnerable, naive, fixed
order: 40
cwe: CWE-778
severity: 3
severity_reason: A staff password is guessed and nobody is told
reset-before: true
guide-1-why: A07's hydra run, replayed: Linnea's staff ID against a 40-word list, four guesses at a time. Only a redirect counts as a hit (`S=Location`), and the sign-in has no limit.
guide-2-why: IT's view of the sign-in log. Every failure is there, then Linnea's sign-in from the attacker's address. Nothing read those lines while they were written, so Alerts is empty.
guide-3-why: The naive fix adds one rule: 20 failed sign-ins from one address in 10 minutes. The same hydra run.
guide-4-why: The rule fires on the 20th failure from the attacker's box: "Brute force from 10.68.0.20". hydra found the password anyway; now somebody knows.
guide-5-why: After a Reset, A07's password spray: one likely password, `Vinter2021!`, once against each of the 14 staff IDs.
guide-6-why: Thirteen failures and Mattias's sign-in, all from one address, and "No alerts.": the spray never gets near 20.
guide-7-why: Fixed counts the same failures two more ways: per account (5 in 15 minutes) and across all accounts (10 in 5 minutes). hydra again.
guide-8-why: Both rules fire: "Brute force against linnea.forsberg" on her fifth failure, "Unusual sign-in failures" on the tenth overall. Each alerts once, however many guesses follow.
guide-9-why: After a Reset, the spray again: one failure per account, so no account reaches five.
guide-10-why: The overall rule sees the spray: "Unusual sign-in failures", ten failures across all accounts in five minutes.
guide-1-highlight: 1 valid password found
guide-2-highlight: No alerts.
summary-vulnerability: Every failed sign-in is logged, but no rule reads the log, so a brute force runs to the end and nobody is told.
summary-exploit: hydra finds `Kanelbulle1` for `linnea.forsberg` after about 25 failures; the log holds every one, and Alerts says "No alerts."
summary-fix: Fixed alerts on 5 failures for one account in 15 minutes and on 10 failures across all accounts in 5 minutes, so a spray alerts too.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Logging_Vocabulary_Cheat_Sheet.html
source: intranet/src/variants/brute-force-no-alert
---

## What

A log nobody reads is a record of what already happened, not a defence. The intranet's staff sign-in (A07's single
sign-on) writes a line for every sign-in: `sign-in failed for <staff ID> from <address>` or `signed in: <staff ID>
from <address>`. So a brute force leaves a clear trail. But no rule watches the log, and nobody is told while it
runs: the attacker guesses until a password works, and the first person to read those lines is the one investigating
the break-in, weeks later.

IT reads the sign-in log and its alerts in **Nordvik Ops · Logs** (`ops/logs` under the intranet), an internal tool
on the office network. The sign-in itself has no limit on guesses in any mode: stopping the guessing is A07's lesson.
This one asks whether anybody notices.

The attacker runs A07's two attacks from the attacker's box (`10.68.0.20`): hydra's brute force against one staff ID,
and the password spray, one password against every staff ID. The Victim pane is IT's view. Lines, alerts and the
alert rules' counts stay until a Reset: reset before presenting this again.

## Demo

**1. Vulnerable.** A07's hydra run against Linnea's staff ID:

```attacker-terminal
hydra -I -t 4 -l linnea.forsberg -P /opt/wordlists/a07-passwords.txt intranet -s 8080 http-post-form '/v/brute-force-no-alert/vulnerable/sso/login:staff=^USER^&secret=^PASS^:S=Location'
```

`login: linnea.forsberg   password: Kanelbulle1`, and `1 valid password found`. Now IT's view:

```victim-link
ops/logs
```

About 25 lines of `WARN intranet: sso: sign-in failed for linnea.forsberg from 10.68.0.20`, and among the last
ones `INFO intranet: sso: signed in: linnea.forsberg from 10.68.0.20`. Everything is in the log, and Alerts says
"No alerts.": nobody was told, so nobody asked Linnea whether that sign-in was hers.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The team adds the rule most teams write first: 20 failed
sign-ins from one address in 10 minutes. The same hydra run:

```attacker-terminal
hydra -I -t 4 -l linnea.forsberg -P /opt/wordlists/a07-passwords.txt intranet -s 8080 http-post-form '/v/brute-force-no-alert/naive/sso/login:staff=^USER^&secret=^PASS^:S=Location'
```

```victim-link
ops/logs
```

One alert: "Brute force from 10.68.0.20", "20 failed sign-ins from one address in 10 minutes". Now reset the intranet
(the log, the alerts and the rule's count start empty), and run A07's password spray: one likely password against all
14 staff IDs:

```attacker-terminal
hydra -I -t 4 -L /opt/wordlists/a07-staff.txt -p 'Vinter2021!' intranet -s 8080 http-post-form '/v/brute-force-no-alert/naive/sso/login:staff=^USER^&secret=^PASS^:S=Location'
```

```victim-link
ops/logs
```

`login: mattias.holmgren   password: Vinter2021!` in the terminal; on the viewer 13 failures, one per staff ID, and
Mattias's sign-in. "No alerts.": a spray makes one guess per account, so it never comes near 20 from one address. An
attacker with more addresses (a botnet, a cloud account) spreads even a brute force below the line.

**3. Fixed.** Reset the intranet first, then switch to *Fixed* (press `3`). hydra again:

```attacker-terminal
hydra -I -t 4 -l linnea.forsberg -P /opt/wordlists/a07-passwords.txt intranet -s 8080 http-post-form '/v/brute-force-no-alert/fixed/sso/login:staff=^USER^&secret=^PASS^:S=Location'
```

```victim-link
ops/logs
```

Two alerts: "Brute force against linnea.forsberg" (5 failed sign-ins for one account in 15 minutes) and "Unusual
sign-in failures" (10 across all accounts in 5 minutes). Each fires once, at its threshold, however many guesses come
after. Reset the intranet, then the spray:

```attacker-terminal
hydra -I -t 4 -L /opt/wordlists/a07-staff.txt -p 'Vinter2021!' intranet -s 8080 http-post-form '/v/brute-force-no-alert/fixed/sso/login:staff=^USER^&secret=^PASS^:S=Location'
```

```victim-link
ops/logs
```

One alert: "Unusual sign-in failures". No account had five failures, but thirteen failures in a minute across the
staff list is not a normal morning. The spray still found Mattias's password: an alert doesn't stop an attack, it
tells someone to act (lock the account, ask Mattias, block the address).

## Why

The plumbing writes a line for every failure, then hands it to the mode's `$alerting`, which returns the alerts to
raise. `vulnerable.php` returns none, ever:

```php
$alerting = static fn (string $staff, string $ip, Closure $reached): array => [];
```

- The log is complete and correct, and still useless during the attack: a line is only evidence when somebody reads
  it, and here nobody does until it is too late.
- A brute force is loud. Two dozen failures for one account in a few seconds is about the easiest pattern there is
  to detect; without a rule it is just more lines.

The naive fix counts failures per address:

```php
$alerting = static fn (string $staff, string $ip, Closure $reached): array => $reached('ip', $ip, 600, 20)
    ? [['Brute force from ' . $ip, '20 failed sign-ins from one address in 10 minutes']]
    : [];
```

- It sees one shape of attack: many guesses from one machine. A spray turns the pattern on its side (many accounts,
  one guess each), so 13 failures never reach 20.
- An address says little about who is attacking. Spread over a few hundred addresses, even hydra's run is a handful of
  failures each.

## Fix

`fixed.php` counts the same failures by the account they target and across all accounts:

```php
$alerting = static function (string $staff, string $ip, Closure $reached): array {
    $alerts = [];
    $account = strtolower($staff);
    if ($reached('account', $account, 900, 5)) {
        $alerts[] = ['Brute force against ' . $account, '5 failed sign-ins for one account in 15 minutes'];
    }
    if ($reached('all', 'all', 300, 10)) {
        $alerts[] = ['Unusual sign-in failures', '10 failed sign-ins across all accounts in 5 minutes'];
    }
    return $alerts;
};
```

- **Per account.** Guesses against one staff ID add up wherever they come from, so a botnet doesn't hide a brute
  force. The ID is lower-cased first, so `Linnea.Forsberg` counts as Linnea.
- **Across all accounts.** A spray stays under every per-account and per-address threshold; the total number of
  failures doesn't. Ten in five minutes is far above an ordinary morning at Nordvik, and far below a spray.
- **Once per window.** `$reached` (the plumbing's) is true when a key's count reaches the threshold and the rule hasn't
  alerted for that key in the last window. Both are taken under the counter's lock, so four guesses at once can't raise
  it twice or skip it, and a slow, steady attack that brings the count back to five doesn't either. One alert per
  attack, not one per guess: an alert nobody reads because there are hundreds is no better than none.
- An alert is for people: it names what happened and to whom, so IT can lock the account or ask Linnea. Tune the
  numbers to your own traffic; the point is that some rule reads every failure.
- **What it still misses.** A slow, low spray (under ten failures in any five minutes, under five per account in
  fifteen) stays below both rules, and in this lab a successful sign-in after many failures raises no alert of its own.
  Real monitoring adds rules over longer windows and treats "failures, then a success" as the strongest signal of all.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Logging failures is half the job; something has to read the log and tell a person while the attack runs.
- Count failures per account and overall, not only per address: a spray and a botnet slip under a per-address rule.
- Alert once per pattern and window, at the threshold, so an alert means something.
- Blocking the guesses (rate limits, lockouts) is A07's lesson; alerting is what tells you they're happening.
- Weakness: [CWE-778: Insufficient Logging](https://cwe.mitre.org/data/definitions/778.html).
- Further reading: the [OWASP Logging Vocabulary Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Vocabulary_Cheat_Sheet.html)
  (`authn_login_fail_max`, `authn_login_lock`) and the
  [Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html).
