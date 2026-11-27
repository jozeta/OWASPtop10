---
id: sqli-auth-bypass
category: A03
vulnerability: SQL injection
title: Logging in without a password
target: shop
entry: login
modes: vulnerable, naive, fixed
cwe: CWE-89
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html
source: shop/src/variants/sqli-auth-bypass
---

## What

The Nordvik login form builds its SQL query by gluing strings together.

## Demo

Sign in as the admin without knowing the password. Try the first line, then the second.

```victim
admin' -- -
```

```victim
admin' #
```

## Why

User input becomes part of the query structure, so a quote and a comment end the password check.

## Fix

Use parameterised queries: the database never treats the input as SQL.

## Recap

Never concatenate input into SQL.
