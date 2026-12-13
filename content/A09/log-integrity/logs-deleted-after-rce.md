---
id: logs-deleted-after-rce
category: A09
vulnerability: Unprotected logs
title: An intruder who deletes the only log
target: intranet
entry: it/network
modes: vulnerable, naive, fixed
order: 50
cwe: CWE-778
severity: 4
severity_reason: An intruder with code execution erases the only evidence
reset-before: true
needs: logstore
copy: 1
guide-1-field: host
guide-1-submit: default
guide-4-field: host
guide-4-submit: default
guide-6-field: host
guide-6-submit: default
guide-7-field: host
guide-7-submit: default
guide-10-field: host
guide-10-submit: default
guide-11-field: host
guide-11-submit: default
guide-13-field: host
guide-13-submit: default
guide-14-field: host
guide-14-submit: default
guide-1-why: A03's command injection, replayed: the `;` ends the ping and `id` runs on the intranet server as `www-data`, the web server's user. Its output is printed under ping's.
guide-2-why: IT's view of the intranet's log. The check was logged before it ran: first the address it came from, then the whole payload as typed, `host=10.68.0.11; id`.
guide-3-why: Back to Network check: the attacker knows where the log lives (`/tmp/ops/log/…`) and that the web server's user owns it.
guide-4-why: The same injection, now with `rm -f` on the log file. The check is logged first, then the command deletes the file, that line included. `rm` prints nothing.
guide-5-why: The log is gone, and with it every trace of `id` and of the deletion: "No log entries." IT sees an empty log, not an attack.
guide-6-why: The naive fix writes every line twice: to the log and to a backup copy, in another folder of the same server. The same `id` first.
guide-7-why: The attacker deletes the log file, as before. The backup copy is still there.
guide-8-why: The viewer finds the log missing and shows the backup copy: the `id` line and the deletion are visible again. A backup helps until the attacker looks for it.
guide-9-why: Back to Network check to look around.
guide-10-why: `ls` on the backup folder: one file, this mode's backup. It sits on the same box, owned by the same user, so whatever runs as `www-data` can read or delete it.
guide-11-why: One `rm -f` with both paths: the log and its backup.
guide-12-why: "No log entries." again. A second copy on the same host only adds one more path to delete.
guide-13-why: Fixed ships every line to the log store, another host that only takes appends, before the check runs. The same `id`.
guide-14-why: The same deletion. The line naming it was shipped before `rm` ran, and nothing on the intranet can delete the store's copy.
guide-15-why: The viewer reads the store: both lines are there, the `rm -f` one included, and the alert "The local log lost lines": the intranet's file holds fewer lines than it shipped.
guide-2-highlight: host=10.68.0.11; id
guide-5-highlight: No log entries.
summary-vulnerability: The intranet's only log is a file on the intranet itself, writable by the user its code runs as.
summary-exploit: Through Network check's command injection the attacker runs `id`, then `rm -f` on the log file: Nordvik Ops · Logs says "No log entries."
summary-fix: Fixed ships every line to a log store on another host that only takes appends, and alerts when the local log loses lines.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html
source: intranet/src/variants/logs-deleted-after-rce
---

## What

A log is evidence, and evidence an intruder can reach is evidence they can destroy. The intranet's IT page **Network
check** (A03's command injection, unchanged) writes a line for every check before it runs it:
`INFO intranet: network: check from <address> host=<host>` (the address first, the typed host last). The line goes
to a file on the intranet server, in `/tmp/ops/log/`, owned by `www-data`: the user Apache runs as, and so the user
every command the injection starts runs as too. Whoever gets code execution on the server can edit or delete the only record of how they got it.

IT reads the log in **Nordvik Ops · Logs** (`ops/logs` under the intranet), an internal tool on the office network.
Network check runs the injected command in every mode: stopping that is A03's lesson. This one asks whether the log
survives the attacker. Fixed ships the lines to the **log store**, a separate service on its own network, which the
lesson needs (`needs: logstore`, the `a09` profile).

The Victim pane is first the attacker's browser on Network check, then IT's view of the log. The log, its backup and
the log store's copy stay until a Reset: reset before presenting this again.

## Demo

**1. Vulnerable.** In *Host name or IP address*, the shop's address and a second command after a semicolon:

```victim
10.68.0.11; id
```

The ping runs, and under it `uid=33(www-data) gid=33(www-data) groups=33(www-data)`: code execution as the web
server's user. Now IT's view:

```victim-link
ops/logs
```

One line: `INFO intranet: network: check from … host=10.68.0.11; id`. The attack is on record. Back to Network check:

```victim-link
it/network
```

The attacker deletes the record:

```victim
10.68.0.11; rm -f /tmp/ops/log/logs-deleted-after-rce-vulnerable.log
```

The page shows the ping and nothing more (`rm -f` prints nothing). IT looks again:

```victim-link
ops/logs
```

"No log entries." Not the `id`, not the deletion: the file that held them is gone, and an empty log looks like a quiet
day.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The team keeps a backup copy: every line is also written to
`/tmp/ops/backup/`, and the viewer falls back to it when the log file is missing. The same two commands:

```victim
10.68.0.11; id
```

```victim
10.68.0.11; rm -f /tmp/ops/log/logs-deleted-after-rce-naive.log
```

```victim-link
ops/logs
```

"The log file is missing. Showing the backup copy." The `id` line and the deletion are back. But the attacker runs
commands on the same server as the backup:

```victim-link
it/network
```

```victim
10.68.0.11; ls /tmp/ops/backup
```

`logs-deleted-after-rce-naive.log` under the ping. One `rm -f` takes both:

```victim
10.68.0.11; rm -f /tmp/ops/log/logs-deleted-after-rce-naive.log /tmp/ops/backup/logs-deleted-after-rce-naive.log
```

```victim-link
ops/logs
```

"No log entries." again. The backup was a second copy within the attacker's reach, not a copy out of it.

**3. Fixed.** Switch to *Fixed* (press `3`). Every line is also sent to the log store, another service on its own
network, before the check runs. The same `id`, and the same deletion of both files:

```victim
10.68.0.11; id
```

```victim
10.68.0.11; rm -f /tmp/ops/log/logs-deleted-after-rce-fixed.log /tmp/ops/backup/logs-deleted-after-rce-fixed.log
```

```victim-link
ops/logs
```

The viewer reads the log store: both lines, `host=10.68.0.11; id` and `host=10.68.0.11; rm -f …`, and the
alert "The local log lost lines", `intranet: 0 lines on the server, 2 shipped`. The local file is still gone (the
injection still runs), but the evidence and the deletion itself are on record, out of the attacker's reach, and IT is
told.

## Why

`network-check.php`, the same in every mode, writes the line before it runs the check and hands it to the mode's
`$sinks`. The local file is always one of them. `vulnerable.php` has no other:

```php
$sinks = ['backup' => false, 'ship' => false];
```

- The log is on the machine it records, and owned by the user the attacked code runs as. Code execution as that user
  is write access to the log: delete it, cut it, or edit out the lines that matter.
- An attacker deletes the log right after the step that gave them a foothold, so the most important lines are the
  first to go.

The naive fix adds a backup:

```php
$sinks = ['backup' => true, 'ship' => false];
```

- Same server, same owner. `ls` finds the copy in seconds, and one `rm -f` takes both.
- The viewer even says the log file is missing, but only while the backup survives; once both are gone it is an empty
  log again.

## Fix

`fixed.php` ships every line to the log store:

```php
$sinks = ['backup' => false, 'ship' => true];
```

- **Another host.** The log store runs on its own network, `oplog`, where only the intranet can reach it; the attacker's
  box has no route to it. A command on the intranet can still delete the local file, not the store's copy.
- **Append only.** The store takes `POST` of one line and `GET` of the last ones, from the intranet's address only. No
  route deletes or overwrites a line, so code execution on the intranet can't delete a shipped line or change it.
- **Shipped before the command runs.** The line naming the payload reaches the store before the payload can do
  anything, the `rm -f` line included.
- **Detects the deletion.** Each line carries the local line count. When the local file holds fewer lines than were
  shipped, the viewer raises "The local log lost lines"; when the next line arrives with a smaller count, the store
  keeps that alert. The deletion is itself evidence.
- **What it still misses.** An attacker who can stop the shipping (kill the process, block the network) leaves no
  lines after that point. One who can send lines can flood the store: this lab's store keeps the last 500 lines per
  source, so a flood of appends pushes older lines out, and the viewer shows only the last 30. Real systems keep logs
  for a fixed time rather than a fixed count, alert on a burst of lines and on a source that goes quiet, and keep logs on
  a host whose own access is separately protected and audited.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Logs on the server they describe can be destroyed by anyone who takes over that server.
- A backup on the same box, owned by the same user, is one more file to delete.
- Ship log lines off the box as they are written, to a store that only appends and that the monitored host cannot
  administer; alert when a source's local log shrinks or stops.
- Blocking the injection is A03's lesson; keeping the evidence is this one.
- Weakness: [CWE-778: Insufficient Logging](https://cwe.mitre.org/data/definitions/778.html).
- Further reading: the [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)
  ("Protection": tamper detection, sending logs to a separate system).
