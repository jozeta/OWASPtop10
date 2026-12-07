---
id: forced-browsing
category: A01
vulnerability: Forced browsing
title: Monthly customer reports nobody links to
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 60
cwe: CWE-425
severity: 4
severity_reason: Unlinked monthly reports with every customer's data, found by guessing names
guide-1-why: `ffuf` asks the portal for every word of a list of common paths and prints the ones that answer 200. No sign-in, no cookie: `reports` is new.
guide-1-highlight: reports
guide-2-why: The folder in the Victim pane: the server lists its files, a report per month.
guide-3-why: November's report: every customer's email address and what they owe, served with no session at all.
guide-4-why: The same wordlist against Naive: `reports` is gone from the hits. The naive fix turned the folder's listing off.
guide-5-why: The folder is the portal's Page not found now.
guide-6-why: The files are still there, and their names follow the month. A wordlist of the twelve months of 2021 finds `2021-09`, `2021-10` and `2021-11`.
guide-7-why: One of the names ffuf found: the report again, still with no session.
guide-8-why: The common paths against Fixed: only the public pages, `login` and `reset`.
guide-9-why: The months against Fixed: nothing. Every report needs an admin's session now.
guide-10-why: The report's address in the Victim pane: Page not found, the same answer as for a file that doesn't exist.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html
source: portal/src/variants/forced-browsing
guide-2-highlight: 2021-11-customers.txt
summary-vulnerability: The portal serves `reports/` and its files to anyone: nothing links them, and nothing checks who asks.
summary-exploit: `ffuf` with a common-paths wordlist finds `reports`, its listing names three reports, and the November one holds every customer's email and balance.
summary-fix: Every report checks the session's role, `allow: (user) => user?.role === "admin"`; anyone else gets the portal's ordinary 404.
---

## What

Every month, Nordvik's Finance team exports a customer report for the accountant:
`reports/2021-11-customers.txt`, with every customer's username, email address, city and open
amount. No page of the portal links to it, so nobody thought it needed a sign-in. It needs none.

An attacker doesn't need a link. A wordlist of common paths finds `reports/`, and if the folder
lists its files, that is the end of it. If it doesn't, the file names still follow a pattern: one per
month, so a second wordlist of months finds them.

This is **forced browsing**: requesting a resource directly because the server serves it to anyone
who knows (or guesses) its address. Being unlinked or unlisted is not an access check.

## Demo

**1. Vulnerable.** No sign-in, no cookie. From the attacker box, run `ffuf` against the portal with
a small wordlist of common paths (`-s` prints only the hits, `-mc 200` keeps only the pages that
answer):

```attacker-terminal
ffuf -s -mc 200 -w /opt/wordlists/common-paths.txt -u http://portal:3000/v/forced-browsing/vulnerable/FUZZ
```

`login` and `reset` are the portal's public pages. `reports` is new. Open it in the Victim pane:

```victim-link
reports/
```

The server's **Index of /reports/**: three reports, September to November. Open the latest:

```victim-link
reports/2021-11-customers.txt
```

Every customer's email address and what they owe, without a session. The trace strip shows the
check each report gets: "reports: GET /reports/2021-11-customers.txt: no session → served".

**2. Naive fix.** Switch to *Naive fix* (press `2`); nothing to reset, the reports only read.
Someone has turned the folder's listing off. Run the same wordlist against Naive:

```attacker-terminal
ffuf -s -mc 200 -w /opt/wordlists/common-paths.txt -u http://portal:3000/v/forced-browsing/naive/FUZZ
```

`reports` is gone from the hits, and `reports/` in the Victim pane is the portal's **Page not
found**:

```victim-link
reports/
```

But the files are still there, and their names follow the month. Fuzz the month instead, with a
wordlist of the twelve months of 2021:

```attacker-terminal
ffuf -s -mc 200 -w /opt/wordlists/months-2021.txt -u http://portal:3000/v/forced-browsing/naive/reports/FUZZ-customers.txt
```

`2021-09`, `2021-10` and `2021-11`. Open one in the Victim pane:

```victim-link
reports/2021-11-customers.txt
```

**3. Fixed.** Switch to *Fixed* (press `3`) and run both wordlists against it:

```attacker-terminal
ffuf -s -mc 200 -w /opt/wordlists/common-paths.txt -u http://portal:3000/v/forced-browsing/fixed/FUZZ
```

```attacker-terminal
ffuf -s -mc 200 -w /opt/wordlists/months-2021.txt -u http://portal:3000/v/forced-browsing/fixed/reports/FUZZ-customers.txt
```

Neither wordlist finds the reports: the first shows only `login` and `reset`, the second nothing.
Open the report's address in the Victim pane:

```victim-link
reports/2021-11-customers.txt
```

**Page not found**, the same as a page that doesn't exist, signed in as Anna or not, so the answer
doesn't even confirm that the file is there. Signed in as admin (`admin`, `nordvik-admin-demo-only`),
the same address serves the report.

## Why

The vulnerable reports let anyone through:

```ts
allow: () => true,
```

Nothing asks who is requesting the file. The only protection was that no page linked to it, and an
attacker doesn't follow links: they guess addresses, and wordlists make guessing cheap.

The naive fix keeps that line and turns the listing off:

```ts
listing: false,
```

That hides the names, not the files. The names are predictable (`2021-MM-customers.txt`), so the
attacker enumerates them: twelve requests, three hits. Any name a person picks so a person can find
it again, a date, an id, `backup`, `old`, is a name a wordlist has.

## Fix

The fixed portal checks the role on every report, from the server-side session's user:

```ts
allow: (user) => user?.role === "admin",
```

Every resource carries its own access check. Being unlinked, unlisted or hard to guess is not one:
it only decides how long an attacker needs to find the address. Anyone who isn't allowed gets the
portal's ordinary 404 page, the same as for a file that isn't there, so a refusal doesn't confirm
that the report exists.

Don't list such paths in `robots.txt` either: it is a public file, and a `Disallow: /reports/` line
advertises the folder to the first person who reads it rather than hiding it.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Every page, file and API checks who is asking, on the server. An unlinked or unlisted address is
  not an access check.
- File names that follow a pattern (dates, ids) are enumerable: a small wordlist finds them.
- Turning off a directory listing hides the names, not the files.
- Refuse with the same 404 as a missing page, so the answer doesn't confirm what exists.
- `robots.txt` advertises paths; it doesn't protect them.
- Weakness: [CWE-425: Direct Request ('Forced Browsing')](https://cwe.mitre.org/data/definitions/425.html).
- Further reading: the [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).
