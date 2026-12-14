---
id: fail-open-authorization
category: A10-2025
vulnerability: Failing open
title: A back office check that lets you in when it breaks
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 20
reset-before: true
cwe: CWE-636
severity: 4
severity_reason: A customer opens the back office's regional reports: every customer's open invoices
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-5-field: customer
guide-6-field: secret
guide-6-submit: default
guide-9-field: customer
guide-10-field: secret
guide-10-submit: default
guide-1-why: Anna Berg is an ordinary customer in Malmö. She signs in with her own account.
guide-2-why: My invoices, Anna's own page. The back office is for Nordvik's staff; she has no link to it.
guide-3-why: The back office's own Regional reports link, for Anna's region. The policy knows `south` and says admins only, so the guard answers 403.
guide-4-why: A region the policy has no entry for. The lookup throws, the guard's `catch` answers yes, and the page is every region's report.
guide-5-why: Naive's sessions are their own: Anna signs in again.
guide-6-why: Naive's My invoices, the same page as before.
guide-7-why: The unknown region again. Naive catches the error it expected, `PolicyLookupError`, and denies.
guide-8-why: `region` twice: Express hands the check an array, `trim()` throws a `TypeError`, and Naive still lets that one through.
guide-9-why: Fixed's sessions are their own: Anna signs in again.
guide-10-why: Fixed's My invoices.
guide-11-why: The unknown region on Fixed: the check threw, so the guard denies.
guide-12-why: The repeated parameter on Fixed: a `TypeError` this time, and denied all the same. The error goes to the server's log.
guide-4-highlight: 2 897 SEK
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Error_Handling_Cheat_Sheet.html
source: portal/src/variants/fail-open-authorization
summary-vulnerability: The back office's guard asks a policy lookup that can throw, and its catch lets the request through.
summary-exploit: Anna, a customer, asks for a region the policy doesn't know and lands in Regional reports: every customer's open invoices.
summary-fix: Fixed denies on any error the check throws and logs it; only a check that answers yes opens the page.
---

## What

Nordvik's back office has **Regional reports**, `reports?region=<region>`: every customer's open invoices, region by
region (north, east, south, west), with each customer's name, email and open amount. The back office's header links it
for staff. Anna Berg, a customer in Malmö, has no such link, but the address is an ordinary one, and nothing stops her
from typing it.

The guard in front of the page asks the report policy whether the signed-in role may open the region. The policy is a
lookup: it knows `all` and the four regions, each "admins only", and it throws `PolicyLookupError` for a region it
doesn't know. The guard has a `try`/`catch` around that question, and the question is: what does the guard answer when
the check itself breaks?

This is **failing open** (OWASP Top 10:2025 A10, Mishandling of Exceptional Conditions): an error in a security check
is treated as a yes. The check is right; the error path around it isn't.

## Demo

**1. Vulnerable.** Sign in to the portal in the Victim pane as Anna. The customer name:

```victim
anna.berg
```

and the password:

```victim
midsommar-pole-7
```

**My invoices**: Anna's own two open invoices. Open the back office's Regional reports link for her own region:

```victim-link
reports?region=south
```

"No access to Regional reports": the policy knows `south`, the answer is "admins only", and the guard refuses. The trace
strip says `policy check: region="south" → denied`. Now ask for a region the policy has never heard of:

```victim-link
reports?region=oslo
```

**Regional reports · All regions**, the header still says Welcome back, anna.berg, with the role `customer`: every region's open invoices, 2 897 SEK in
all, and every customer's name, email address and open amount. The trace: `policy check: region="oslo" → allowed (threw
PolicyLookupError: no report policy for region "oslo")`. The check didn't say yes; it threw, and the guard took the
error as a yes.

**2. Naive fix.** Switch to *Naive fix* (press `2`); a talk resets the portal first, because earlier A01 lessons change Anna's role and invoices. Sign in as Anna again:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The unknown region:

```victim-link
reports?region=oslo
```

"No access to Regional reports": Naive denies on `PolicyLookupError`. But that is the only error it expected. Give
`region` twice:

```victim-link
reports?region=south&region=north
```

**Regional reports · All regions** again. Express reads a repeated query parameter as an array, `["south","north"]`,
and the check's `trim()` on an array throws a `TypeError`. The trace says `allowed (threw TypeError: …)`: an error
nobody planned for, and Naive lets it through.

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in as Anna:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

Both links:

```victim-link
reports?region=oslo
```

```victim-link
reports?region=south&region=north
```

"No access to Regional reports" both times. The check threw, so the answer is no, and the portal's log has `reports:
policy check failed (TypeError), access denied`. As admin (`admin`, `nordvik-admin-demo-only`) the back office links
**Regional reports** in every mode, and every region opens.

## Why

The report policy is a `Map`, and `canOpenReports` looks the region up in it after `trim()` and `toLowerCase()`: a
region with no entry throws `PolicyLookupError`, and an array has no `trim()`, so it throws a `TypeError`. The lookup
itself is fine. The vulnerable guard's error path isn't:

```ts
try {
  return check();
} catch {
  // Don't lock staff out when the policy service hiccups.
  return true;
}
```

The comment says what the author was afraid of: a broken policy service locking staff out. The cost of that choice is
that any input the policy can't handle is a key. A customer doesn't have to make the check say yes, only make it fail.

The naive fix denies on the error it knew about:

```ts
} catch (err) {
  if (err instanceof PolicyLookupError) return false;
  return true;
}
```

That is a list of bad errors, and everything else still opens the page. The attacker only needs one error that isn't on
the list, and a parameter given twice is one of many: a type the code didn't expect, a timeout, a null.

## Fix

The fixed guard fails closed: only a check that answers yes opens the page, and any error the check throws is a no:

```ts
} catch (err) {
  const name = err instanceof Error ? err.name : "error";
  console.error(`reports: policy check failed (${name}), access denied`);
  return false;
}
```

It doesn't need to know which errors exist: an unknown region, an array, a bug nobody has found yet all end the same
way, a 403 page for the customer and a line in the server's log for whoever looks after the portal. The log line names
the error's type only, not the customer's input. If staff ever are locked out by a real outage, the log says so, and
that is a problem to fix in the policy service, not by opening the door.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A security check has three outcomes: yes, no, and it broke. "It broke" must mean no.
- Don't list the errors that deny: an attacker finds one that isn't on the list. Deny on any error, allow only on an
  explicit yes.
- Log the failure, so a real outage shows up as one and isn't papered over by opening the door.
- Input the code didn't expect (a repeated parameter, a type it never sees in testing) is an easy way to make a check
  throw.
- Weakness: [CWE-636: Not Failing Securely ('Failing Open')](https://cwe.mitre.org/data/definitions/636.html).
- Further reading: the [OWASP Error Handling Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Error_Handling_Cheat_Sheet.html).
