---
id: default-credentials
category: A05
vulnerability: Default credentials
title: The print server still has its factory accounts
target: intranet
entry: login
modes: vulnerable, naive, fixed
order: 10
cwe: CWE-1392
severity: 4
severity_reason: The print server's factory password opens every document the staff print, payslips included
guide-2-field: account
guide-3-field: secret
guide-3-submit: default
guide-5-field: account
guide-6-field: secret
guide-6-submit: default
guide-7-field: account
guide-8-field: secret
guide-8-submit: default
guide-10-field: account
guide-11-field: secret
guide-11-submit: default
guide-12-field: account
guide-13-field: secret
guide-13-submit: default
guide-1-why: This opens the vendor's Administrator's guide, the link in the sign-in page's footer, open to anyone on the office network. Its table "Default accounts" lists two, with their passwords.
guide-2-why: The first factory account, as the guide prints it: `admin`.
guide-3-why: Its factory password, also `admin`. Nobody changed it at install: the print queue opens, "Signed in as admin (Administrator)".
guide-4-why: HR's payslip run, held at the printer. The preview shows its first page: the CEO's salary, then Finance's. Everything the staff print passes through this queue.
guide-5-why: The naive setup wizard asked for a new admin password. The factory sign-in again:
guide-6-why: Refused: "Wrong account name or password." The admin password was changed at setup.
guide-7-why: The guide's second account, `service`, for the vendor's technician. The setup wizard never mentioned it.
guide-8-why: Still its factory password: the queue opens, "Signed in as service (Service technician)".
guide-9-why: The technician's account sees every job too: the same payslips.
guide-10-why: Fixed ships no built-in accounts. `admin` first:
guide-11-why: Refused. There is no account named admin any more, so its factory password opens nothing.
guide-12-why: Then the technician's account:
guide-13-why: Refused too. The only account is Henrik's, named and with the password he chose at setup, and it still signs in.
summary-vulnerability: The print server ships `admin`/`admin` and `service`/`fjordprint`, printed in its own guide, and nobody changed them.
summary-exploit: The guide's factory login opens the print queue, and HR's payslip job shows the CEO's salary.
summary-fix: No built-in accounts: setup creates a named account per administrator with a chosen password.
guide-3-highlight: Jobs held for release at the printer.
guide-4-highlight: Payslip November 2021
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html
source: intranet/src/variants/default-credentials
---

## What

Nordvik's print server runs **Fjordprint Print Manager 4.2**, a vendor product, and its web console is
on the intranet: the print queue, held jobs and their previews. Every document the staff print passes
through it, the payslips HR prints every month included.

The installer never asked for new passwords. So the console still has the accounts it left the factory
with, and the vendor publishes those: its **Administrator's guide**, linked from the console's own
sign-in page, has a table of them. Anyone on the office network can read it, and sign in with what it
says. This is **default credentials**, the oldest misconfiguration there is: printers, cameras, routers
and admin consoles are found with them every day, by people and by bots that try the vendor's list.

Here the Victim pane is the attacker's own browser: someone on the office network with no staff account.

## Demo

**1. Vulnerable.** The console's sign-in page links the vendor's guide in its footer. Open it:

```victim-link
docs/admin-guide
```

Chapter 2, **Default accounts**: `admin` / `admin` for the administrator, and `service` / `fjordprint`
for the vendor's technician, then "Change these passwords during setup." Sign in with the first one, in
the panel beside the guide. The account:

```victim
admin
```

and its factory password:

```victim
admin
```

**Print queue**, "Signed in as admin (Administrator)", with three held jobs. The trace strip shows
`fjordprint: admin signed in with the factory password`. Open HR's job:

```victim-link
jobs/1042
```

"Nordvik AB · Payslip November 2021": the first of 38 pages, the CEO's monthly salary on its first line.

**2. Naive fix.** Switch to *Naive fix* (press `2`). This time the setup wizard asked for a new admin
password. The factory sign-in again:

```victim
admin
```

```victim
admin
```

"Wrong account name or password.", and the trace shows `fjordprint: sign-in refused for admin`. But the
guide lists a second account, for the vendor's technician, and the wizard never asked about it:

```victim
service
```

```victim
fjordprint
```

The queue opens, "Signed in as service (Service technician)". Open the same job:

```victim-link
jobs/1042
```

The same payslips. The technician's account can see every job.

**3. Fixed.** Switch to *Fixed* (press `3`) and try both factory accounts:

```victim
admin
```

```victim
admin
```

```victim
service
```

```victim
fjordprint
```

Both answer "Wrong account name or password.": Fixed has no built-in accounts. The console still works for
the people setup named: Henrik Dahl, the systems administrator, signs in with his own account and the
password he chose.

## Why

`vulnerable.php` is the console as it left the factory:

```php
'admin' => factory('admin'),
'service' => factory('fjordprint'),
```

- A factory password is not a secret. The vendor prints it in the guide, and every installation of the
  product has the same one, so it is on every list of default passwords on the internet.
- Nothing forced the change. The console works with the defaults, so nobody had a reason to touch them.
- A print server holds what people print: payslips, board minutes, invoices. Being "only the printer" does
  not make it harmless.

The naive fix changed the password someone asked about, and missed the account nobody mentioned:

```php
'service' => factory('fjordprint'),
```

- Products often ship more than one account: a service or support login for the vendor's technician, a
  read-only monitor, an API user. A setup wizard that asks only for the admin password leaves the others
  as they were.
- The service account is just as documented as the admin one. The attacker reads the next line of the
  same table.

## Fix

`fixed.php` ships no built-in accounts. Setup creates a named account for each administrator, and the
vendor's `admin` and `service` are disabled:

```php
'henrik.dahl' => chosen(
```

- **No default accounts at all.** Setup makes each administrator an account of their own, with a password
  they choose, stored as a bcrypt hash (`chosen(…)`). A factory account that doesn't exist can't be signed
  in to.
- **Every built-in account, not only admin.** List what the product ships with (service, support, guest,
  API users) and disable or change each one. The vendor's documentation is where the attacker looks, so
  look there first.
- **Force the change.** Good products refuse to run with a default password, or make one unique per device
  (printed on its label). Put "changed every default" in the install checklist, and scan for defaults:
  your own network is on the bots' lists too.
- **Keep consoles off the user network.** A print server's admin pages belong on a management network,
  behind a staff sign-on with MFA.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A vendor's default password is published: in the manual, and on every list of defaults.
- Change or disable every built-in account, not only the one called admin: service, support and API users
  too.
- Prefer named accounts with their own passwords, a unique password per device, and setup that refuses to
  finish with a default.
- Keep admin consoles off the network your users are on.
- Weakness: [CWE-1392: Use of Default Credentials](https://cwe.mitre.org/data/definitions/1392.html).
- Further reading: the [OWASP Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html).
