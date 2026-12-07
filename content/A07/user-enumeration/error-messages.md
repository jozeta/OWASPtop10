---
id: user-enum-messages
category: A07
vulnerability: User enumeration
title: Error messages that tell who has an account
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 40
cwe: CWE-204
severity: 1
severity_reason: Tells which usernames have an account
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-3-field: customer
guide-4-field: secret
guide-4-submit: default
guide-8-field: address
guide-8-submit: default
guide-9-field: address
guide-9-submit: default
guide-1-why: A stranger's name in the sign-in, with any password.
guide-2-why: "No customer with that username." The portal says the name is not a customer.
guide-3-why: Now a customer's name, Erik's.
guide-4-why: "Wrong password for that customer." A different message: the name is a customer. Two messages are a yes/no answer.
guide-5-why: ffuf posts 30 likely names with the password `x` and keeps the answers with the second message: every one of the five accounts, none of the 25 strangers.
guide-6-why: Naive gives the sign-in one message for both cases. The same ffuf finds nothing.
guide-7-why: But "Forgot your password?" also knows who is a customer.
guide-8-why: A stranger's address: "No customer uses nils.ek@nordvik.example."
guide-9-why: A customer's address: "We have sent a 6-digit code to erik.lund@nordvik.example." The reset form tells them apart.
guide-10-why: ffuf asks the reset form about the same 30 names as addresses: the same five customers, and each of them is mailed a real code.
guide-11-why: Fixed answers every name with "Invalid username or password.". Matching that text and counting: `30`, every name the same.
guide-12-why: The reset form says "If … is registered, we have sent a 6-digit code to it." to everyone: `30` again. Apart from the address typed, the answers are the same bytes.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html#authentication-and-error-messages
source: portal/src/variants/user-enum-messages
guide-4-highlight: Wrong password for that customer.
guide-5-highlight: sofia.nyman
summary-vulnerability: The sign-in answers differently for an unknown username and a wrong password, so it tells anyone who is a customer.
summary-exploit: ffuf posts 30 likely names and keeps those answering `Wrong password for that customer`: all five real accounts, no strangers.
summary-fix: Fixed gives every path the same answer, `Invalid username or password.`, with the same status and no cookie.
---

## What

A failed sign-in can fail for two reasons: nobody has that username, or the password is wrong. A
portal that says which one it was tells every visitor who is a customer. That is **user
enumeration**. It needs no password and changes nothing, yet it turns a list of likely names into a
list of real accounts: the targets for password guessing, credential stuffing and phishing.

Nordvik's customer portal is helpful in exactly this way. The sign-in says "No customer with that
username." or "Wrong password for that customer.", and "Forgot your password?" says "No customer uses"
an address it does not know.

## Demo

**1. Vulnerable.** Sign in in the Victim pane as someone who is not a customer. The username:

```victim
nils.ek
```

and any password:

```victim
x
```

"No customer with that username." Now try a customer's username:

```victim
erik.lund
```

with the same password:

```victim
x
```

"Wrong password for that customer." Two messages, two answers to the question "is this a customer?".
The attacker box has a list of 30 likely names: common role accounts and Nordic first.last names.
ffuf posts each with the password `x` and prints the names whose answer matches the second message:

```attacker-terminal
ffuf -s -w /opt/wordlists/a07-customers.txt -u http://portal:3000/v/user-enum-messages/vulnerable/login -X POST -H 'Content-Type: application/x-www-form-urlencoded' -d 'customer=FUZZ&secret=x' -mr 'Wrong password for that customer'
```

Five names: `admin`, `erik.lund`, `anna.berg`, `sofia.nyman` and `lars.holm`, every account the
portal has, and none of the 25 strangers. The trace strip shows one username lookup per name.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The developer gives the sign-in one message for
both cases. Run the same ffuf against it:

```attacker-terminal
ffuf -s -w /opt/wordlists/a07-customers.txt -u http://portal:3000/v/user-enum-messages/naive/login -X POST -H 'Content-Type: application/x-www-form-urlencoded' -d 'customer=FUZZ&secret=x' -mr 'Wrong password for that customer'
```

Nothing: every name gets "Invalid username or password.". But the sign-in is not the only form that
knows who is a customer. Open "Forgot your password?" in the Victim pane:

```victim-link
reset
```

and ask for a code for a stranger:

```victim
nils.ek@nordvik.example
```

"No customer uses nils.ek@nordvik.example." For a customer:

```victim
erik.lund@nordvik.example
```

"We have sent a 6-digit code to erik.lund@nordvik.example." The attacker box has the same 30 names
as addresses, and ffuf asks the reset form about each one:

```attacker-terminal
ffuf -s -w /opt/wordlists/a07-emails.txt -u http://portal:3000/v/user-enum-messages/naive/reset -X POST -H 'Content-Type: application/x-www-form-urlencoded' -d 'address=FUZZ' -mr 'We have sent a 6-digit code'
```

The same five customers, as addresses. Each of them was also sent a real reset code: the trace shows
`mail to erik.lund@nordvik.example: Your Nordvik reset code`.

**3. Fixed.** Reset the customer portal first (the naive run filled five mailboxes with codes), then
switch to *Fixed* (press `3`). A matcher for the old texts would find nothing, but that proves little:
a matcher for text the page never shows finds nothing anywhere. So match what Fixed does say, and
count the hits, for the sign-in:

```attacker-terminal
ffuf -s -w /opt/wordlists/a07-customers.txt -u http://portal:3000/v/user-enum-messages/fixed/login -X POST -H 'Content-Type: application/x-www-form-urlencoded' -d 'customer=FUZZ&secret=x' -mr 'Invalid username or password' | wc -l
```

and for the reset form:

```attacker-terminal
ffuf -s -w /opt/wordlists/a07-emails.txt -u http://portal:3000/v/user-enum-messages/fixed/reset -X POST -H 'Content-Type: application/x-www-form-urlencoded' -d 'address=FUZZ' -mr 'sent a 6-digit code' | wc -l
```

`30` and `30`: every name and every address, customer or stranger, gets the same answer. Ask for a
code in the Victim pane with the two addresses above: both answers read "If … is registered, we have
sent a 6-digit code to it.", with the code form under it. Erik still gets his code; Nils, who has no
account, gets nothing, and the page cannot tell them apart. No other pattern helps the attacker
either: apart from the address the form typed, the two answers are the same bytes.

Each reset run asks for a code for all five customers, and the portal sends a customer at most 3
codes in 15 minutes, counted across all modes and lessons. Reset the customer portal after this lesson,
so the next reset-code lesson starts with codes to spare.

## Why

The vulnerable sign-in looks the customer up by username first and refuses with a message of its own
when there is none. Only then does it check the password, with a second message:

```ts
if (!(await kit.lookup())) return kit.refuse("No customer with that username.");
if (!user) return kit.refuse("Wrong password for that customer.");
```

- Each message is true, and meant kindly: a customer who mistyped a username learns it at once. But
  the visitor who reads the message is not always the customer. To the attacker, the two messages
  are a yes-or-no answer to "does this account exist?", one request per name.
- The two pages differ in length too, so a tool needs no message at all: ffuf's `-fs` (filter by
  size) sorts the same list.

The naive fix makes the sign-in say "Invalid username or password." both times, and leaves the reset
as it was:

```ts
resetNotice: (a, known) => (known ? { notice: `We have sent a 6-digit code to ${a}.`, stage: "code" } : { notice: `No customer uses ${a}.`, stage: "ask" }),
```

- Every form that takes a username or an address is a question about it: sign-in, "Forgot your
  password?", sign-up ("That username is taken") and a change of address. Fixing one leaves the
  others answering.

## Fix

`fixed.ts` passes nothing: the portal's default sign-in and its default reset, which both answer
without saying whether the account exists.

```ts
export const fixed: ModeFactory = (deps) => enumerationRouter(deps, {}).router;
```

- **One answer for every path.** The sign-in says "Invalid username or password." for an unknown
  username and a wrong password, with the same status and no cookie. The reset answers every address
  with "If … is registered, we have sent a 6-digit code to it." and the code form, and mails the code
  only to an address the portal holds. If you add a sign-up form, it does the same: "We have sent a
  link to finish your sign-up", and the mail to an existing address says that it already has an
  account.
- **The same page, not only the same words.** Status, headers, cookies and length must match too;
  the stack test compares the whole answer, byte for byte, for `erik.lund` and `nils.ek`.
- **Then mind the clock.** The same page is not enough if a stranger's answer comes faster. The
  default sign-in runs bcrypt for every name, against a dummy hash when nobody has it, so a stopwatch
  learns nothing either (the stack test compares the medians). The next lesson, timing-based
  enumeration, shows what an early return costs. The code step of the reset answers alike too: "That
  code is wrong or has expired." for a wrong code, an expired one and an address with no code at all.
- **Usernames are not secrets.** Uniform answers make enumeration slower and noisier, not
  impossible; account security still rests on rate limits, strong passwords and MFA.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Different answers for "no such account" and "wrong password" tell anyone who has an account.
- Every form that takes a username or an address leaks the same way: sign-in, reset, sign-up.
- Answer every case alike (message, status, cookies, length), send what only the account holder may
  see by mail, and remember that response time can leak too.
- Weakness: [CWE-204: Observable Response Discrepancy](https://cwe.mitre.org/data/definitions/204.html).
- Further reading: the OWASP [Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html#authentication-and-error-messages)
  and the [Forgot Password Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html).
