---
id: log-injection
category: A09
vulnerability: Log injection
title: A forged sign-in in the log
target: intranet
entry: sso/login
modes: vulnerable, naive, fixed
order: 30
reset-before: true
cwe: CWE-117
severity: 2
severity_reason: Forged log lines put a colleague at the keyboard
guide-1-why: One failed sign-in from the attacker's box. `$'…\n'` is bash for a real line break, so the typed staff ID holds two: the forged success sits between them, and `date -u` stamps it like the server's own lines.
guide-2-why: IT's view of the sign-in log. The second line says Henrik signed in from an office address. He didn't: it is the middle of the staff ID the attacker typed.
guide-3-why: The naive fix removes `\n` from the staff ID before writing the line. The same request as before.
guide-4-why: Without its line breaks the attempt is glued onto one failure line. Odd-looking, but no record starts with the forged text.
guide-5-why: The same request with `\r`, a carriage return. Naive only removes `\n`, so the CR goes into the file.
guide-6-why: A browser reads a lone CR as a line break, and so does a terminal that prints the file, so the forged sign-in stands on its own line again.
guide-7-why: Fixed writes each event as one JSON object, so the server's own fields come first and the typed staff ID is one escaped string.
guide-8-why: The carriage-return version against Fixed: json_encode escapes `\r` the same way.
guide-9-why: Two records, `"event":"sso.failed"` from `10.68.0.20`, with `\n` and `\r` inside the `staff` string. The forged text is there to read, but no record starts with it.
guide-2-highlight: INFO sso: signed in: henrik.dahl from 10.20.4.17
summary-vulnerability: The sign-in pastes the typed staff ID into a text log line, so a line break in it starts a line of the attacker's own.
summary-exploit: One failed sign-in with a line break in the staff ID adds "signed in: henrik.dahl" to the log, a sign-in that never happened.
summary-fix: Fixed writes each event as one JSON object; `json_encode` escapes `\n`, `\r` and U+2028, so no value can end its line.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html
source: intranet/src/variants/log-injection
---

## What

A log is evidence only while each line is what the application wrote. The intranet's staff sign-in (A07's single
sign-on) writes a line for every sign-in, failed or not, and pastes the **staff ID as typed** into it. The staff ID is
the attacker's text. A line break in it ends the application's line, and whatever comes after it is a line the
attacker wrote: here, a sign-in by Henrik Dahl, the systems administrator, from an office address, at a time the
attacker chose. An investigator reading the log finds Henrik at the keyboard and the attacker's own attempt looking
like noise.

IT reads the sign-in log in **Nordvik Ops · Logs** (`ops/logs` under the intranet), an internal tool on the office
network. The sign-in itself is A07's, with no limit on guesses: stopping password guessing is A07's lesson. This one
asks whether the log can be trusted.

The attacker sends one sign-in with `curl` from the attacker's box (`10.68.0.20`); the Victim pane is IT's view of
the log. A carriage return (CR) on its own is a line break to the browser that shows the log (HTML reads every CR as
one) and to a terminal that prints the file. Lines stay until a Reset: reset before presenting this again.

## Demo

**1. Vulnerable.** One failed sign-in. The staff ID is three parts with a line break between them: `henrik.dahl from
10.20.4.17`, the forged line, and a last failure whose end the server writes itself (` from 10.68.0.20`), so every
line looks right:

```attacker-terminal
curl -s -o /dev/null -w '%{http_code}\n' --data-urlencode $'staff=henrik.dahl from 10.20.4.17\n'"$(date -u +%FT%TZ) INFO sso: signed in: henrik.dahl from 10.20.4.17"$'\n'"$(date -u +%FT%TZ) WARN sso: sign-in failed for nobody" -d secret=x http://10.68.0.13:8080/v/log-injection/vulnerable/sso/login
```

`200`: the sign-in page again, "Wrong staff ID or password." Now IT's view:

```victim-link
ops/logs
```

Three lines, all well formed: a failure for `henrik.dahl from 10.20.4.17`, then
`<time> INFO sso: signed in: henrik.dahl from 10.20.4.17`, then a failure for `nobody` from the attacker's address.
Henrik never signed in. The intranet wrote one line; the attacker wrote the rest of it.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The team now removes `\n` from the staff ID before writing the
line. The same request:

```attacker-terminal
curl -s -o /dev/null -w '%{http_code}\n' --data-urlencode $'staff=henrik.dahl from 10.20.4.17\n'"$(date -u +%FT%TZ) INFO sso: signed in: henrik.dahl from 10.20.4.17"$'\n'"$(date -u +%FT%TZ) WARN sso: sign-in failed for nobody" -d secret=x http://10.68.0.13:8080/v/log-injection/naive/sso/login
```

```victim-link
ops/logs
```

One line: the three parts glued together after `sign-in failed for`. It reads oddly, and no record starts with the
forged text. Now with a carriage return, `\r`, instead:

```attacker-terminal
curl -s -o /dev/null -w '%{http_code}\n' --data-urlencode $'staff=henrik.dahl from 10.20.4.17\r'"$(date -u +%FT%TZ) INFO sso: signed in: henrik.dahl from 10.20.4.17"$'\r'"$(date -u +%FT%TZ) WARN sso: sign-in failed for nobody" -d secret=x http://10.68.0.13:8080/v/log-injection/naive/sso/login
```

```victim-link
ops/logs
```

Under the glued line, the forged sign-in stands on its own line again. In the file it is still one line holding two
CRs; the browser, like a terminal, starts a new line at each.

**3. Fixed.** Switch to *Fixed* (press `3`). Both requests:

```attacker-terminal
curl -s -o /dev/null -w '%{http_code}\n' --data-urlencode $'staff=henrik.dahl from 10.20.4.17\n'"$(date -u +%FT%TZ) INFO sso: signed in: henrik.dahl from 10.20.4.17"$'\n'"$(date -u +%FT%TZ) WARN sso: sign-in failed for nobody" -d secret=x http://10.68.0.13:8080/v/log-injection/fixed/sso/login
```

```attacker-terminal
curl -s -o /dev/null -w '%{http_code}\n' --data-urlencode $'staff=henrik.dahl from 10.20.4.17\r'"$(date -u +%FT%TZ) INFO sso: signed in: henrik.dahl from 10.20.4.17"$'\r'"$(date -u +%FT%TZ) WARN sso: sign-in failed for nobody" -d secret=x http://10.68.0.13:8080/v/log-injection/fixed/sso/login
```

```victim-link
ops/logs
```

Two records, each one JSON object,
`{"time":"…","level":"WARN","event":"sso.failed","ip":"10.68.0.20","staff":"henrik.dahl from 10.20.4.17\n…"}`, and
the same with `\r`. The attempt is all there to read, escaped inside `staff`, and no record
starts with the forged text. (A long record wraps on the screen; it is still one record.) Henrik's real sign-in writes
`"event":"sso.signed_in"` with the address it came from.

## Why

The plumbing hands each sign-in to the mode's `$format` and appends what it returns to the log as it is.
`vulnerable.php` builds the line by pasting the values into a string:

```php
$format = static fn (array $e): string => "{$e['time']} {$e['level']} sso: " . ($e['event'] === 'sso.failed' ? 'sign-in failed for ' : 'signed in: ') . "{$e['staff']} from {$e['ip']}";
```

- `$e['staff']` is what the client typed: any length, any characters. A line-oriented log has one separator, the line
  break, and the attacker can type it.
- The forged line copies the real format exactly, time stamp included, so nothing on the screen tells it apart. Even
  the address at the end of the last line is the server's own.

The naive fix removes the one character the developer thought of:

```php
$format = static fn (array $e): string => "{$e['time']} {$e['level']} sso: " . ($e['event'] === 'sso.failed' ? 'sign-in failed for ' : 'signed in: ') . str_replace("\n", '', $e['staff']) . " from {$e['ip']}";
```

- `\r` is a line break to an HTML page, to a terminal and to many log tools, and U+2028 or U+0085 are to some
  others. A blocklist of separators is never complete, and every reader of the log has its own.
- The value is still pasted into a format whose fields are told apart only by position and spaces.

## Fix

`fixed.php` writes structured records instead of building a line:

```php
$format = static function (array $e): string {
    $staff = mb_scrub($e['staff'], 'UTF-8');
    $e['staff'] = mb_strcut($staff, 0, 256, 'UTF-8');
    if (strlen($staff) > 256) {
        $e['staff_cut'] = '+' . (strlen($staff) - strlen($e['staff'])) . ' bytes, sha256:' . substr(hash('sha256', $staff), 0, 8);
    }
    return json_encode($e, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES);
};
```

- **One JSON object per event.** `json_encode` escapes every control character (`\n`, `\r`, U+2028 and U+2029 as
  `\u2028`, `\u2029`), a quote and a backslash, so no value can end its record or pass for another field, whatever
  separator the attacker tries. Log tools parse the record instead of guessing where a field ends.
- **The server's fields first, the client's last.** `time`, `level`, `event` and `ip` come from the server and have a
  fixed shape; `staff` is the attacker's text, and it is a string inside the record, never the record's start.
- **Capped, and it says so.** A staff ID over 256 bytes is cut on a character boundary and the record gets
  `staff_cut`: how many bytes were left out and a hash of the whole value. The record always fits the log's line limit,
  so a long value can't break the JSON or push fields out of it.
- Encode at the point of writing, for the log's format: the same staff ID is escaped differently for HTML (the viewer
  does that) and for a database (A03's bound parameters).

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A log line built from strings is only as trustworthy as the least trusted value pasted into it.
- Write structured records (JSON, one object per event) with an encoder, server fields first; don't strip characters.
- Cap untrusted values and mark the cut, so a record stays whole and says when it is incomplete.
- Weakness: [CWE-117: Improper Output Neutralization for Logs](https://cwe.mitre.org/data/definitions/117.html).
- Further reading: the [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html),
  "Event collection" (sanitising event data against log injection).
