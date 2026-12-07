---
id: phish-bot
category: A01
vulnerability: Open redirect
title: The sign-in sends Erik to the look-alike
target: portal
entry: login
modes: vulnerable, naive, fixed
cwe: CWE-601
severity: 3
severity_reason: A fixture lesson
summary-vulnerability: A fixture flaw.
summary-exploit: A fixture exploit.
summary-fix: A fixture fix.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Unvalidated_Redirects_and_Forwards_Cheat_Sheet.html
source: portal/src/variants/phish-bot
---

## What

A sign-in link whose `next` is the attacker's page.

## Demo

The link, written for the vulnerable mode:

```victim-bot
erik-follows-portal-link login?next=http://{{collector}}/phish/portal/vulnerable
```

And the backslash, written for the naive mode:

```victim-bot
erik-follows-portal-link login?next=/%5C{{collector}}/phish/portal/naive
```

## Why

The sign-in redirects anywhere.

## Fix

Allow only the portal's own paths.

## Recap

Never take a URL.

See [CWE-601](https://cwe.mitre.org/data/definitions/601.html).
