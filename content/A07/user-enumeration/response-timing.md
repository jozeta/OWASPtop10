---
id: user-enum-timing
category: A07
vulnerability: User enumeration
title: Response times that tell who has an account
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 50
cwe: CWE-208
severity: 1
severity_reason: Tells which usernames have an account, from response times
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-3-field: customer
guide-4-field: secret
guide-4-submit: default
guide-1-why: A stranger's name in the sign-in, with a wrong password.
guide-2-why: "Invalid username or password."
guide-3-why: A customer's name, Erik's, with the same wrong password.
guide-4-why: The same message, the same page. The browser shows nothing more, but the attacker has a clock.
guide-5-why: curl prints how long each answer took: about 0.21 s for erik.lund, 0.002 s for nils.ek. A real customer's failure waits 200 ms; an unknown name answers at once.
guide-6-why: Naive makes an unknown name wait a random 0 to 200 ms. One request no longer tells: nils.ek answers sometimes fast, sometimes slow.
guide-7-why: But a customer always waits the full 200 ms, a stranger 100 on average. The mean of ten, as a bar: the customers' bars are twice as long.
guide-8-why: Fixed makes every failure wait the same 200 ms, after the same bcrypt work. Four bars of the same length.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html#authentication-and-error-messages
source: portal/src/variants/user-enum-timing
guide-5-highlight: nils.ek 0.00
summary-vulnerability: A wrong password waits 200 ms only for a real customer; an unknown name answers at once, so the clock tells which names exist.
summary-exploit: curl times one sign-in per name: about `0.21` s for `erik.lund` and `0.002` for `nils.ek`, behind the same message.
summary-fix: Fixed runs bcrypt against a dummy hash for unknown names and delays every failure by the same 200 ms.
---

## What

The previous lesson made every refusal read the same. But a page has one more property an attacker
can measure: how long it took. If the server does more work for a real account than for a name that
does not exist, the response time answers the question the message no longer does. That is
**timing-based user enumeration**, a kind of observable timing discrepancy.

Nordvik's portal slows down password guessing: a wrong password waits 200 ms before it answers. A
username nobody has answers at once, because there is no account to protect. Every refusal says
"Invalid username or password.", and the stopwatch tells the rest.

## Demo

**1. Vulnerable.** Sign in in the Victim pane as someone who is not a customer. The username:

```victim
nils.ek
```

and a wrong password:

```victim
wrong-guess
```

"Invalid username or password." Now a customer's username:

```victim
erik.lund
```

with the same password:

```victim
wrong-guess
```

The same message, the same page. The browser shows nothing more, but the attacker box has a clock.
curl prints how long each answer took, in seconds:

```attacker-terminal
for u in erik.lund nils.ek; do curl -s -o /dev/null -w "$u %{time_total}\n" -X POST http://portal:3000/v/user-enum-timing/vulnerable/login -d customer=$u -d secret=wrong-guess; done
```

About `0.21` for `erik.lund` and `0.002` for `nils.ek`. One request per name sorts a list into
customers and strangers. The trace strip says why: `failure delay: 200 ms (known customer)` and
`failure delay: 0 ms (unknown name)`.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The developer makes an unknown name wait too, a
random time between 0 and 200 ms. Run the same loop three times:

```attacker-terminal
for u in erik.lund nils.ek; do curl -s -o /dev/null -w "$u %{time_total}\n" -X POST http://portal:3000/v/user-enum-timing/naive/login -d customer=$u -d secret=wrong-guess; done
```

Now `nils.ek` sometimes answers in `0.03` and sometimes in `0.19`: one request no longer tells. But
the customer's side has not changed. Every failure for a real account still costs bcrypt and the full
200 ms, while the stranger's wait averages 100 ms. Ask ten times per name and take the mean:

```attacker-terminal
for u in erik.lund nils.ek sofia.nyman olle.berg; do for i in $(seq 10); do curl -s -o /dev/null -w '%{time_total}\n' -X POST http://portal:3000/v/user-enum-timing/naive/login -d customer=$u -d secret=wrong-guess; done | python3 -c "import sys,statistics as s; m=round(s.mean(float(x) for x in sys.stdin)*1000); print('%-12s %4d ms %s' % ('$u', m, '#' * (m // 10)))"; done
```

`erik.lund` and `sofia.nyman` come out above 200 ms, with bars twice as long as those of `nils.ek` and
`olle.berg`, around 100. Ten requests per name, and the list sorts as cleanly as before.

**3. Fixed.** Switch to *Fixed* (press `3`) and take the mean of ten again:

```attacker-terminal
for u in erik.lund nils.ek sofia.nyman olle.berg; do for i in $(seq 10); do curl -s -o /dev/null -w '%{time_total}\n' -X POST http://portal:3000/v/user-enum-timing/fixed/login -d customer=$u -d secret=wrong-guess; done | python3 -c "import sys,statistics as s; m=round(s.mean(float(x) for x in sys.stdin)*1000); print('%-12s %4d ms %s' % ('$u', m, '#' * (m // 10)))"; done
```

Four bars of the same length: every name takes the same time, a little over 200 ms. The trace shows
`failure delay: 200 ms` for the known customer and the unknown name alike. The right password still
signs in at once: only a failure waits.

## Why

The vulnerable sign-in looks the customer up first and refuses at once when there is none. Only a
real customer reaches the password check (bcrypt) and the delay:

```ts
if (!(await kit.lookup())) {
return kit.refuse(MESSAGES.invalid);
await sleep(FAIL_DELAY_MS);
```

- The early return is the leak. The message is the same, but one path does nothing and the other
  runs bcrypt and sleeps 200 ms. Even without the delay, bcrypt alone (about 10–20 ms at cost 8)
  separates them. (The portal's shared sign-in check, which the previous lesson's Fixed mode uses,
  already runs bcrypt for every name; this lesson's Vulnerable and Naive modes skip it with their own
  early return.)
- Over a network the gap still shows. Jitter is a few milliseconds on a LAN and tens over the
  internet; a difference of 200 ms survives it, a difference of 20 with more samples, and averaging
  removes what is left.

The naive fix adds a random wait for unknown names only:

```ts
const jitter = randomInt(0, FAIL_DELAY_MS + 1);
```

- Random noise does not hide a difference in averages, it only costs more samples. The stranger's
  wait has a mean of 100 ms and the customer's is always 200 ms plus bcrypt; the mean of ten
  requests is enough to tell them apart, and the mean of a hundred is unmistakable.

## Fix

`fixed.ts` makes every sign-in do the same work. One query runs bcrypt against the customer's stored
hash or, for a name nobody has, against `DUMMY_HASH`, a bcrypt hash of a random string at the same
cost, and returns the customer only when both the name and the password match:

```ts
const params = [kit.username, kit.secret, DUMMY_HASH];
SELECT c.id, crypt($2, COALESCE(c.password_hash, $3)) = COALESCE(c.password_hash, $3) AS matches
```

Then every failure waits the same 200 ms:

```ts
if (!row || row.id === null) {
await sleep(FAIL_DELAY_MS);
return kit.refuse(MESSAGES.invalid);
```

- **The same work on every path.** No early return before the expensive step: a dummy hash with the
  same algorithm and cost makes an unknown name cost what a wrong password costs. The stack test
  takes 12 samples of each and finds the medians and the means within a few milliseconds.
- **Then the same delay.** A deliberate delay is fine for slowing guessing, as long as every failure
  gets it. Jitter on one path only adds noise, and averaging removes noise.
- **Every form, again.** "Forgot your password?" does a little more for a registered address too (it
  stores a code; the mail itself goes out after the answer). That difference is one small INSERT:
  measured against this portal, a median of 1.4 ms for a customer's address and 1.3 ms for a
  stranger's, a tenth of a millisecond, below the noise of a single request and far below
  bcrypt's 20 ms. This lesson is about the sign-in, where the gap is large; a determined attacker
  with thousands of samples could still look for the reset's. The same rule applies everywhere: do
  the slow parts (mail, hashing) after answering, or on every path.
- **Rate limits still matter.** Constant time makes enumeration expensive; a per-account and
  per-source limit, and MFA, make the list worth little.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A uniform message is not enough: the response time can still say whether an account exists.
- An early return before the expensive step (bcrypt, a delay) is the leak.
- Random jitter only on one path is defeated by averaging; do the same work and wait the same time
  on every path, with a dummy hash for unknown names.
- Weakness: [CWE-208: Observable Timing Discrepancy](https://cwe.mitre.org/data/definitions/208.html).
- Further reading: the OWASP [Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html#authentication-and-error-messages).
