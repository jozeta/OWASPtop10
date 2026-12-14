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
summary-vulnerability: The query glues `name` into the SQL.
summary-exploit: `admin' --` signs in as the admin.
summary-fix: A bound parameter.
guide-1: <b>bold</b> & co
guide-1-field: customer
guide-1-why: The quote closes the <i>name</i> and `--` comments out the rest.
guide-2-wait: 20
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

## Why

User input becomes part of the query structure.

## Fix

Use parameterised queries.

## Recap

Never concatenate input into SQL. [CWE-89: SQL Injection](https://cwe.mitre.org/data/definitions/89.html).
