---
id: sqli-second-order
category: A03
vulnerability: SQL injection
title: Sign up as admin, change the admin's password
target: shop
entry: register
modes: vulnerable, naive, fixed
order: 60
cwe: CWE-89
severity: 5
severity_reason: Changes the admin's password and takes the account over
guide-1-field: customer
guide-2-field: address
guide-3-field: secret
guide-3-submit: default
guide-5-field: secret
guide-5-submit: default
guide-7-field: customer
guide-8-field: secret
guide-8-submit: default
guide-9-field: customer
guide-10-field: address
guide-11-field: secret
guide-11-submit: default
guide-12-field: customer
guide-13-field: secret
guide-13-submit: default
guide-15-field: secret
guide-15-submit: default
guide-17-field: customer
guide-18-field: secret
guide-18-submit: default
guide-1-why: The sign-up stores this name exactly as typed (that query is safe). The harm comes later, when another query reads the stored name back and pastes it into its SQL.
guide-2-why: Any address will do: the address isn't what the attack needs.
guide-3-why: Signing up stores the account and signs you in as `admin' -- -`. Nothing odd has happened yet: the name is only text in the database.
guide-4-why: Change password holds the second query: on submit, the shop reads our stored name back and builds `UPDATE ... WHERE username = 'admin' -- -'` from it.
guide-5-why: The comment cuts the UPDATE to `WHERE username = 'admin'`, so the shop sets this password on the admin's row, not on ours.
guide-6-why: To prove it, sign in again from the shop's sign-in page, this time as the admin.
guide-7-why: The real admin account: we never knew its password.
guide-8-why: The password we just chose works for `admin`: the back office opens. Change password rewrote the admin's row.
guide-9-why: The plain payload first. The naive fix checks names at sign-up for comment characters.
guide-10-why: Any address: the page keeps it when it refuses the name.
guide-11-why: The naive fix refuses `--`, `#` and `/*` in a new username: "Usernames can't contain --, # or /*." Nothing is stored.
guide-12-why: This name needs no comment: in the UPDATE it becomes `WHERE username = 'admin' OR 'a'='b'`, and the false `OR` leaves only the admin's row.
guide-13-why: The refused page kept the address, so a password signs up. The stored name now waits for the second query, as in Vulnerable.
guide-14-why: Change password again: it reads our stored name back into its UPDATE.
guide-15-why: The stored name finishes the query by itself, so this password lands on the admin's row.
guide-16-why: Prove it from the sign-in page, as in Vulnerable.
guide-17-why: The admin account, whose password we never knew.
guide-18-why: The naive password works for `admin`: the back office again. The blocklist at the door never saw a comment.
summary-vulnerability: Change password reads the stored username back and pastes it into an `UPDATE`, so a name saved safely at sign-up is injected later.
summary-exploit: Signing up as `admin' -- -` and changing the password rewrites the admin's password, and the new one opens the back office.
summary-fix: The `UPDATE` binds every value and finds the row by the session's `id`, not by a name read back from the database.
guide-8-highlight: Welcome back, admin
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html
source: shop/src/variants/sqli-second-order
---

## What

The Nordvik shop lets you **sign up** and, once signed in, **change your password**. Sign-up is done
right: the username goes into the database through a bound `INSERT`, so nothing you type there can
change that query. A name like `admin' -- -` is just stored, as text, and nothing happens.

Later, Change password builds its `UPDATE` from that stored username, because "it comes from our
own database, so it is safe". It is not: the payload has been sitting in the database, harmless,
until a second query trusted it. This is **second-order SQL injection** (also called stored
injection). The input was handled correctly at the door, and the flaw is where the data is used.

## Demo

**1. Vulnerable.** Open *Sign up* and register with this username:

```victim
admin' -- -
```

any email address:

```victim
mallory@example.org
```

and any password, then sign up:

```victim
x
```

The shop signs you in and shows your account: nothing odd has happened yet. Now open *Change
password*:

```victim-link
account/password
```

and choose a new password:

```victim
taken-over-2026
```

"Your password has been changed." Whose? Go to the sign-in page:

```victim-link
login
```

and sign in as the admin:

```victim
admin
```

with the password you just set:

```victim
taken-over-2026
```

You are in the **back office**: the password you changed was the admin's, not yours.

**2. Naive fix.** Switch to *Naive fix* (press `2`) and register the first name again:

```victim
admin' -- -3
```

```victim
mallory@example.org
```

```victim
x
```

The shop now says usernames can't contain `--`, `#` or `/*`. Someone blocked the comment characters
at sign-up. But a comment is not needed: make the stored name finish the query itself, with a
condition that is false, so the `WHERE` still matches only the admin:

```victim
admin' OR 'a'='b
```

The page kept the email address, so only a password is missing:

```victim
x
```

Now change the password:

```victim-link
account/password
```

```victim
taken-over-naive
```

and sign in as the admin:

```victim-link
login
```

```victim
admin
```

```victim
taken-over-naive
```

The back office again.

**3. Fixed.** Switch to *Fixed* (press `3`) and run the same steps once more, with the name
`admin' -- -4` and the new password `taken-over-fixed`. The hostile name is stored and "Your password
has been changed", but signing in as `admin` with `taken-over-fixed` fails: only the account you
registered (sign in as `admin' -- -4`) has the new password. The change-password query uses the
account's id, `WHERE id = ?`, so the stored name never becomes SQL.

All three modes share the shop's users, so each part uses its own hostile name and its own new
password, and proves itself whatever the parts before it did. Repeating the demo? Press **Reset**
(`R`) first: the names from the last run are still taken.

## Why

This is the line in `vulnerable.ts` that builds the query:

```ts
const sql = `UPDATE users SET password_hash = MD5(?) WHERE username = '${row!["username"]}'`;
```

`row.username` was read from the database a moment earlier, with a safe, bound `SELECT`. With the
stored name `admin' -- -`, the database receives:

```sql
UPDATE users SET password_hash = MD5(?) WHERE username = 'admin' -- -'
```

- The bound `INSERT` at sign-up did its job: it stored the exact text. Escaping or bounds at the
  door cannot know where the data will be used later.
- "It comes from our own database" is not a security property. The database holds whatever users
  once typed, and a value is only as trustworthy as its origin: here, an attacker.
- The password hash is bound, but the *name* is concatenated, so the condition now reads `WHERE
  username = 'admin'` and the rest is a comment. The admin's row is rewritten.
- Validating at input time (the naive fix) is not the fix: the set of dangerous strings depends on
  the query that uses them, which sign-up does not know.

## Fix

Two changes in `fixed.ts`, one idea:

```ts
const SQL = "UPDATE users SET password_hash = MD5(?) WHERE id = ?";
await db.execute(SQL, [secret, user.id]);
```

- **Bind every value, whatever its origin.** Data read from the database, a queue, a file or a
  header is input like any other.
- **Use the key, not the name.** The session knows the user's `id`, so there is no need to read
  a name back and paste it into SQL.
- **Don't reject the name at sign-up.** `admin' -- -` is accepted on purpose and stays harmless
  once every query binds.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Second-order injection: input is stored safely, then used unsafely by another query later. Safe
  at the door is not safe everywhere.
- Data from your own database is untrusted data. Bind it like anything else.
- Input validation and blocklists at sign-up don't fix it. Bind every value, and prefer ids to
  names for lookups.
- Weakness: [CWE-89: Improper Neutralization of Special Elements used in an SQL Command](https://cwe.mitre.org/data/definitions/89.html).
- Further reading: the [OWASP SQL Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html).
