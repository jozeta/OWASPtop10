---
id: sqli-auth-bypass
category: A03
vulnerability: SQL injection
title: Logging in without a password
target: shop
entry: login
modes: vulnerable, naive, fixed
order: 10
cwe: CWE-89
severity: 5
severity_reason: Signs in as the admin without a password
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-5-field: customer
guide-6-field: secret
guide-6-submit: default
guide-7-field: customer
guide-8-field: secret
guide-8-submit: default
guide-1-why: The `'` closes the username string in the shop's SQL query, and `-- -` comments out the rest of the line, so the `AND password_hash = ...` check never runs.
guide-2-why: The password no longer matters: the query has become `WHERE username = 'admin'`, it returns the admin's row, and the shop signs in whoever that row is.
guide-3-why: The same login, sent as a plain HTTP request: `--data-urlencode` carries the payload, and `-c` keeps the session cookie the shop hands back after it signs us in as admin.
guide-4-why: `-b` sends the stolen admin session back, so the back office opens with no browser and no password at all.
guide-5-why: The plain payload first. The naive fix blocks `--` and ` OR `, and this username has `--` in it.
guide-6-why: The naive fix refuses input that contains `--` or ` OR `: "Your input contains forbidden characters." The query never runs.
guide-7-why: The naive fix blocks `--` and ` OR `, but not `#`. MySQL treats `#` as a comment to the end of the line too, so the password check is cut off again.
guide-8-why: Again the password is never compared: the query is `WHERE username = 'admin'` once more, and the blocklist saw nothing it knew.
guide-9-field: customer
guide-10-field: secret
guide-10-submit: default
guide-9-why: Fixed sends the query text and the values apart, as bound parameters, so the quote and `-- -` stay inside the username value.
guide-10-why: The query still asks for a user named `admin' -- -` with the password `x`. There is none, so the sign-in is refused.
guide-2-highlight: Welcome back, admin
notes-what: Ask the room who has ever built a login form with a string query. Keep your hands off the keyboard until they have said it out loud.
notes-1: Type the quote slowly. Let the room guess what `-- -` does before you press sign in.
notes-2: Pause on "Welcome back, admin" and ask who knows the admin password. Nobody does, and it did not matter.
notes-3: Say that no browser was needed: the same payload works from a script. Skip this step if time is short.
notes-4: Point at the back office opening with only the cookie. If a step fails, switch back to Vulnerable and run step 1 again.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html
source: shop/src/variants/sqli-auth-bypass
summary-vulnerability: The login pastes the `customer` and `secret` fields straight into the SQL string, so a quote in the name changes what the query says.
summary-exploit: `admin' -- -` as the name comments out the password check: the shop signs you in to its back office, "Welcome back, admin".
summary-fix: Bound parameters: `db.execute` sends the name and the password as values for `?` slots, so no input can change the query's shape.
---

## What

The Nordvik shop checks a login with one SQL query. It finds the row whose username matches and
whose stored MD5 hash matches the password. If a row comes back, you're in, as whoever that row is.

The shop builds the query by **pasting the form fields into the SQL text**. Whatever you type
becomes part of the query, so the right characters in the username field change what the query
says. Here they remove the password check, and you sign in as `admin` without knowing the password.

This is the classic SQL injection, and it's still common wherever SQL is built from strings: login
forms, search boxes, report filters, "sort by" parameters.

## Demo

**1. Vulnerable.** In the Victim pane, type this as the username:

```victim
admin' -- -
```

then `x` (any password) as the password, and sign in:

```victim
x
```

The shop takes you straight into its **back office**: "Welcome back, admin", the revenue, the
latest orders and, under *Customers*, every customer's email address. The address bar shows you're now on
`…/admin`. The trace strip below shows the query the shop ran, with your input inside it.

**2. The same attack from the attacker box (optional).** Skip this part when time is short: it repeats
step 1 without a browser. First, send the login with the payload and keep the session cookie the shop
hands back:

```attacker-terminal
curl -s -c ~/shop.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://shop:3000/v/sqli-auth-bypass/vulnerable/login --data-urlencode "customer=admin' -- -" -d secret=x
```

`303 -> …/admin`: the shop redirects you to its back office, the way it does for a real admin.
Now use the stolen session to open it:

```attacker-terminal
curl -s -b ~/shop.jar http://shop:3000/v/sqli-auth-bypass/vulnerable/admin | grep -o 'Welcome back, [^<]*'
```

**3. Naive fix.** Switch to *Naive fix* (press `2`) and try the first payload again:

```victim
admin' -- -
```

```victim
x
```

The shop now says your input contains forbidden characters. Someone added a blocklist for `--` and
` OR `. MySQL has another comment syntax, though. Type it as the username:

```victim
admin' #
```

and any password again, and sign in:

```victim
x
```

You're in the back office again.

**4. Fixed.** Switch to *Fixed* (press `3`) and try the first payload again:

```victim
admin' -- -
```

with any password:

```victim
x
```

"Invalid username or password.": the payload is now just a strange username that doesn't exist, and
`admin' #` fares the same. The trace shows a query that never changes, with your input listed
separately as parameters. A real account still works: `erik.lund` with the password
`lingonberry-2021`.

## Why

This is the line in `vulnerable.ts` that builds the query:

```ts
const sql = `SELECT id, username, role FROM users WHERE username = '${u}' AND password_hash = MD5('${p}')`;
```

`u` and `p` are the raw form fields. With the username `admin' -- -`, the database receives:

```sql
SELECT id, username, role FROM users WHERE username = 'admin' -- -' AND password_hash = MD5('x')
```

- The `'` closes the string literal early, so `admin` is a complete value.
- `-- ` starts a comment that runs to the end of the line. MySQL needs whitespace after the two
  dashes, and the trailing `-` keeps that space from being trimmed away.
- Everything after it, including `AND password_hash = …`, is never evaluated.

What's left is `WHERE username = 'admin'`. It returns the admin's row, and the code trusts any row
that comes back. `db.query(sql)` sends one string, and MySQL can't tell which characters the
developer wrote and which ones the user typed: **data has become code**.

The same flaw allows much more than this: `' OR 1=1 -- -` signs in as the first user in the table,
and later lessons use it to read the whole database.

## Fix

Keep the query text constant and send the values separately, as **bound parameters**:

```ts
const SQL = "SELECT id, username, role FROM users WHERE username = ? AND password_hash = MD5(?)";
const params = [username, password];
const [rows] = await db.execute(SQL, params);
```

`db.execute` prepares the statement first. MySQL parses `SQL`, with its two `?` placeholders,
before it ever sees the input. The values then arrive as data and fill those slots. A quote, `--`
or `#` inside them is just a character in a username. No input can change the shape of the query,
which is why this works for every payload, including ones nobody has thought of yet.

**Why the naive fix failed.** It rejects input containing `--` or ` OR ` and still concatenates:

- MySQL has three comment styles (`-- `, `#` and `/* */`), and `admin' #` uses one the list
  doesn't know about;
- the check is case-sensitive, so ` or ` passes, and so do `||` and many other rewrites;
- it rejects legitimate input, such as a password with `--` in it.

A blocklist guesses what an attack looks like. Parameters remove the reason the attack worked.

Defence in depth on top of parameters, not instead of them: validate input against what is
allowed (a username pattern, a maximum length), and give the shop's database user only the
privileges it needs. Query builders and ORMs use parameters underneath, until you hand them a
raw string.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Never build SQL by concatenating or interpolating input. Use placeholders (`?`, `$1`) with
  bound parameters: `execute(sql, params)` rather than `query(sql)`.
- A blocklist is not a fix. SQL has too many ways to say the same thing, and the next bypass is one
  character away (`admin' #`).
- Look for SQL built from strings anywhere: template literals, `+`, `format()`, and the "raw"
  escape hatch of your ORM.
- Weakness: [CWE-89: Improper Neutralization of Special Elements used in an SQL Command](https://cwe.mitre.org/data/definitions/89.html).
- Further reading: the [OWASP SQL Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html).
