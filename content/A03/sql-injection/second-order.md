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
guide-8-field: customer
guide-9-field: address
guide-10-field: secret
guide-10-submit: default
guide-11-field: customer
guide-12-field: address
guide-13-field: secret
guide-13-submit: default
guide-1-why: The sign-up stores this name exactly as typed (that query is safe). The harm comes later, when another query reads the stored name back and pastes it into its SQL.
guide-2-why: Any address will do: the address isn't what the attack needs.
guide-3-why: Signing up stores the account and signs you in as `admin' -- -`. Change password will then build `WHERE username = 'admin' -- -'`, which matches the admin.
guide-4-why: A second hostile name from the attacker box, `admin' -- -2`: the `2` sits inside the comment, so it changes nothing. `-c` keeps the new account's session.
guide-5-why: Change password reads our stored name back into `UPDATE ... WHERE username = '...'`, so the comment cuts the query to `WHERE username = 'admin'`: the admin's password changes, not ours.
guide-6-why: The admin now has the password we chose, so a normal sign-in as `admin` works. `-c` keeps the admin's session.
guide-7-why: `-b` sends the admin session back: the back office opens.
guide-8-why: The naive fix refuses `--`, `#` and `/*` at sign-up. This name needs no comment: in the UPDATE it becomes `WHERE username = 'admin' OR 'a'='b'`, and the false `OR` leaves only the admin's row.
guide-9-why: Any address again: only the stored name matters.
guide-10-why: Sign up, then change the password: the UPDATE again matches the admin, because the stored name finishes the query by itself.
guide-11-why: Fixed stores this hostile name as well. Its change-password query uses the account's id as a bound parameter, `WHERE id = ?`, so the stored name never becomes SQL.
guide-12-why: Any address: nothing about the sign-up changes in Fixed.
guide-13-why: Sign up, then change the password: in Fixed the UPDATE matches your own account's id, so signing in as `admin` with `taken-over-fixed` fails.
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

All three modes share the shop's users, so every step below uses its own hostile name and its own
new password: each step proves itself, whatever the steps before it did. Repeating the demo? Press
**Reset** (`R`) first: the names from the last run are still taken.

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
password*, type `taken-over-2026` and submit: "Your password has been changed." Sign out and sign in
as `admin` with `taken-over-2026`. You are in the **back office**: the password you changed was the
admin's, not yours.

**2. The same attack from the attacker box.** Register a second hostile name, `admin' -- -2` (the
`2` is inside the comment, so it changes nothing), and keep the session. It prints `303`: the shop
signed the new account in and sent it to its account page.

```attacker-terminal
curl -s -c ~/shop.jar -o /dev/null -w '%{http_code}\n' -X POST http://shop:3000/v/sqli-second-order/vulnerable/register --data-urlencode "customer=admin' -- -2" -d address=mallory@example.com -d secret=x
```

Change "your" password to one only this step uses. `303` again: the change went through.

```attacker-terminal
curl -s -b ~/shop.jar -o /dev/null -w '%{http_code}\n' -X POST http://shop:3000/v/sqli-second-order/vulnerable/account/password -d secret=taken-over-terminal
```

Sign in as admin with that password and keep the admin's session:

```attacker-terminal
curl -s -c ~/shop.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://shop:3000/v/sqli-second-order/vulnerable/login -d customer=admin -d secret=taken-over-terminal
```

`303 -> …/admin`. Open the back office with it:

```attacker-terminal
curl -s -b ~/shop.jar http://shop:3000/v/sqli-second-order/vulnerable/admin | grep -o 'Welcome back, [^<]*'
```

**3. Naive fix.** Switch to *Naive fix* (press `2`) and register `admin' -- -3`: the shop now says
usernames can't contain `--`, `#` or `/*`. Someone blocked the comment characters at sign-up.
But a comment is not needed: make the stored name finish the query itself, with a condition that
is false, so the `WHERE` still matches only the admin:

```victim
admin' OR 'a'='b
```

with any email address and password again:

```victim
mallory@example.org
```

```victim
x
```

Register with it, change the password to `taken-over-naive`, sign out and sign in as `admin` with
`taken-over-naive`: the back office again.

**4. Fixed.** Switch to *Fixed* (press `3`) and run the first steps once more, with the name
`admin' -- -4` and the password `taken-over-fixed`:

```victim
admin' -- -4
```

```victim
mallory@example.org
```

```victim
taken-over-fixed
```

The hostile name is stored and "Your password has been changed", but signing in as `admin` with
`taken-over-fixed` fails: only the account you registered (sign in as `admin' -- -4`) has the new
password.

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
