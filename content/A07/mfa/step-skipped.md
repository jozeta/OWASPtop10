---
id: mfa-step-skipped
category: A07
vulnerability: MFA step skipped
title: Skipping the sign-in code step
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 110
cwe: CWE-288
severity: 3
severity_reason: Skips the sign-in code for an account whose password is known
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html
source: portal/src/variants/mfa-step-skipped
---

## What

The customer portal's sign-in has two steps again: the password, then a six-digit code the portal
emails. This time the code can't be guessed in one sitting (a new code per sign-in, five tries each). But the
password step already creates the session and only marks it "code pending", and the pages decide
for themselves whether that is enough.

The attacker has Erik's password, not his mailbox. She doesn't type the code at all: she skips the
code page and opens the invoices directly. A second step that the pages don't check is only a
suggestion.

## Demo

**1. Vulnerable.** In the Victim pane, sign in as Erik. His username:

```victim
erik.lund
```

and his password:

```victim
lingonberry-2021
```

"Check your email: Enter the 6-digit code we emailed to e•••@nordvik.example." Erik types the code
from his mail. The attacker, with the same password, signs in from the attacker box and keeps the
cookie:

```attacker-terminal
curl -s -c ~/vulnerable.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/mfa-step-skipped/vulnerable/login -d customer=erik.lund -d secret=lingonberry-2021
```

`303 -> …/login/code`: the portal wants the code. She ignores it and asks for the invoices with the
same cookie:

```attacker-terminal
curl -s -b ~/vulnerable.jar http://portal:3000/v/mfa-step-skipped/vulnerable/invoices | grep -o 'Welcome back, [^<]*'
```

`Welcome back, erik.lund`: his invoices, with the code never entered.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The attacker signs in again:

```attacker-terminal
curl -s -c ~/naive.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/mfa-step-skipped/naive/login -d customer=erik.lund -d secret=lingonberry-2021
```

and the invoices are closed now:

```attacker-terminal
curl -s -b ~/naive.jar http://portal:3000/v/mfa-step-skipped/naive/invoices | grep -o 'Welcome back, [^<]*'
```

Nothing. The page sends her back to the code:

```attacker-terminal
curl -s -b ~/naive.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' http://portal:3000/v/mfa-step-skipped/naive/invoices
```

`303 -> …/login/code`. The fix checks the code on the pages a sign-in lands on, My invoices and the
back office. Account is not one of them:

```attacker-terminal
curl -s -b ~/naive.jar http://portal:3000/v/mfa-step-skipped/naive/account | grep -o 'Refunds go to [^<]*'
```

`Refunds go to SE00 1111 2222 3333 4444 5555.`: Erik's Account page, his bank account for refunds,
on a session that never passed the code. Every page nobody remembered is a way in.

**3. Fixed.** Switch to *Fixed* (press `3`). The attacker signs in:

```attacker-terminal
curl -s -c ~/fixed.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/mfa-step-skipped/fixed/login -d customer=erik.lund -d secret=lingonberry-2021
```

The same `303 -> …/login/code`, but the jar holds no session, only a note that a code is pending.
The invoices:

```attacker-terminal
curl -s -b ~/fixed.jar http://portal:3000/v/mfa-step-skipped/fixed/invoices | grep -o 'Welcome back, [^<]*'
```

Nothing, and the page sends her to sign in, not to the code:

```attacker-terminal
curl -s -b ~/fixed.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' http://portal:3000/v/mfa-step-skipped/fixed/invoices
```

`303 -> …/login`: as far as the pages know, nobody is signed in. Account the same:

```attacker-terminal
curl -s -b ~/fixed.jar http://portal:3000/v/mfa-step-skipped/fixed/account | grep -o 'Refunds go to [^<]*'
```

Nothing. In the Victim pane, Erik with the code from his mail still gets his invoices.

## Why

The password step starts a session marked "code pending" (`stage: "code"`), and `vulnerable.ts`
lets every page take it:

```ts
gate: () => true,
```

- The pages ask one question, "is there a session?", and the password alone answers yes. The code
  page is a page the attacker can simply not visit.
- The code itself is fine: six digits, a new one per sign-in, five tries. Its strength doesn't
  matter when nothing requires it.

The naive fix checks the code, but on a list of pages:

```ts
const CODE_PAGES = ["/invoices", "/admin"];
```

- The list holds the pages a sign-in lands on, the ones the developer tested. Account (where refunds
  go) isn't on it, and neither is the next page someone adds.
- Even the listed pages open as `Invoices` or `invoices/`: the router ignores case and a trailing
  slash, the list compares exact strings.
- A list of pages to protect is allow by default: everything not on it is open to a half-finished
  sign-in.

## Fix

`fixed.ts` has no session until every factor is done:

```ts
pending: false,
```

- **No session after the password.** With `pending: false`, the shared `two-step.ts` keeps a
  separate pending record (its own cookie, `nordvik_portal_pending`, read only by the code page) and
  starts the session only after the right code, with
  `transport.write(res, base, sessions.create(user));`. A half-finished sign-in holds nothing any page
  could admit.
- **Deny by default.** Fixed passes no `gate` and keeps the portal's default, which admits only a
  session with no step pending, on every page at once: invoices, the back office, Account and any page
  added later. There is no list to forget a page in.
- **The pending record is short-lived and scoped.** It lives as long as the code (ten minutes), the
  current pending record is gone after five wrong codes (older ones simply expire: only the newest
  code counts), and the right code uses it up.
- **The code still needs its limits.** Fixed also caps new codes (`capCodes: true`): at most three
  per customer in 15 minutes, counted under a lock, and a fourth sign-in gets "Too many sign-in
  attempts. Try again in 15 minutes." The brute-force lesson (Guessing the emailed sign-in code)
  shows why that cap matters.

The diff below is the real change between the vulnerable and the fixed code; the rest of the
mechanism lives in the shared `two-step.ts`:

## Recap

- A multi-step sign-in is one sign-in: until the last step is done, the user is not signed in, on
  any page.
- Don't hand out the real session after the first factor; keep the pending state apart and create
  the session at the end.
- Enforce it in one place that every route passes (deny by default), never with a per-page check or
  a list of protected pages.
- Weakness: [CWE-288: Authentication Bypass Using an Alternate Path or Channel](https://cwe.mitre.org/data/definitions/288.html).
- Further reading: the [OWASP Multifactor Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html).
