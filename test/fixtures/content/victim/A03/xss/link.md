---
id: xss-link
category: A03
vulnerability: Cross-site scripting
title: A crafted link, and no bot
target: shop
entry: search
modes: vulnerable, fixed
cwe: CWE-79
severity: 3
severity_reason: A fixture lesson
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html
source: shop/src/variants/xss-link
order: 20
---

## What

A search page that reflects the term.

## Demo

```victim-link
search?q=<b>hi</b>
```

## Why

The term is printed raw.

## Fix

Escape it.

## Recap

Encode output for its context.
