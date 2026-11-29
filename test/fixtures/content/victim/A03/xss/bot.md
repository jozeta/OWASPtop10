---
id: xss-bot
category: A03
vulnerability: Cross-site scripting
title: The victim bot does the clicking
target: shop
entry: support
modes: vulnerable, naive, fixed
cwe: CWE-79
severity: 3
severity_reason: A fixture lesson
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html
source: shop/src/variants/xss-bot
order: 10
---

## What

A support message that runs in the admin's browser.

## Demo

Open the crafted link.

```victim-link
search?q=<b>hi</b>
```

Then have the admin read the inbox.

```victim-bot
admin-reads-support
```

And have Erik follow a link.

```victim-bot
erik-follows-link login?msg=hello
```

## Why

The inbox prints the message raw.

## Fix

Escape it.

## Recap

Encode output for its context.
