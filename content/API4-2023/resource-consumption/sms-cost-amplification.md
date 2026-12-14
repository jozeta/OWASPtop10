---
id: sms-cost-amplification
category: API4-2023
vulnerability: Unlimited paid messages
title: A sign-in code that runs up the SMS bill
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 10
needs: vendors
reset-before: true
cwe: CWE-770
severity: 2
severity_reason: Anyone, signed out, runs up Nordvik's SMS bill and floods a customer's phone
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-6-field: customer
guide-7-field: secret
guide-7-submit: default
guide-11-field: customer
guide-12-field: secret
guide-12-submit: default
guide-1-why: Nordvik's back office, in the Victim pane. The admin signs in to see what the SMS provider bills.
guide-2-why: The admin's password. The back office's header links Messaging costs.
guide-3-why: Messaging costs counts every text Fjordtext confirmed sending this month, from the portal's own receipts. Nothing has been texted yet.
guide-4-why: The attacker, signed out, asks the sign-in API for a code for `erik.lund`, 250 times in a loop, and `uniq -c` counts the answers' status codes: every one is a 202, every one a text to Erik's phone.
guide-5-why: The bill again: 250 texts to Erik's number at 0.89 SEK each. One loop of `curl`, no account, a few seconds.
guide-6-why: Naive's sessions are their own: the admin signs in again.
guide-7-why: The admin's password, and Naive's back office.
guide-8-why: The same loop against Naive: five codes, then 429 for the rest. Naive counts five a minute per client address.
guide-9-why: The client address is `req.ip`, and Naive trusts `X-Forwarded-For`. The loop writes a new `10.0.0.$i` in each request: 250 new clients, 250 texts.
guide-10-why: Naive's bill: the five from the plain loop and 250 from the forged addresses.
guide-11-why: Fixed's sessions are their own too: the admin signs in.
guide-12-why: The admin's password, and Fixed's back office.
guide-13-why: The plain loop against Fixed: three codes for Erik, then 429. The limit is per customer, three in 15 minutes.
guide-14-why: The forged addresses change nothing: Fixed never reads the header. Every request is a 429.
guide-15-why: Fixed's bill: the three texts Erik could have asked for himself.
guide-4-highlight: 250 202
guide-5-highlight: 250 messages · 222.50 SEK
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Denial_of_Service_Cheat_Sheet.html
source: portal/src/variants/sms-cost-amplification
summary-vulnerability: The sign-in API texts a code to any customer on request, and nothing limits how often: every text is billed to Nordvik.
summary-exploit: A signed-out loop of 250 requests texts Erik 250 times and adds 222.50 SEK to the bill; Naive's per-address limit falls to a new X-Forwarded-For each time.
summary-fix: Fixed limits codes per customer (3 in 15 minutes), per connection (10 in 15 minutes) and per day (20), counted by the server, never by a header the caller writes.
---

## What

Nordvik's customer portal lets a customer sign in with a code by text message: `POST api/sign-in/sms` with
`{"customer": "<name>"}`, signed out, texts a 6-digit code to the phone number the portal holds for that customer. The
texts go through **Fjordtext**, an SMS provider that bills Nordvik **0.89 SEK a text**. The back office's **Messaging
costs** page shows what Fjordtext bills for the month, customer by customer: the portal keeps a receipt for every text
Fjordtext confirms it sent, and adds them up.

The request can't choose the number (the code goes to the one on file). The portal answers at once and sends the text
afterwards, and every request is counted by the name it asks for, whether or not that name has a number, so in every
mode a customer's name and a made-up one get the same answer at the same speed. But every request that names a customer
with a number costs Nordvik money, and sends a text to a real person's phone. The question is who decides how many.

This is **unrestricted resource consumption** (OWASP API Security Top 10:2023 API4): an API spends something that
costs money or capacity on every call, and nothing limits the calls. Here the resource is a paid third-party service.

Each mode keeps its own bill. After a run it has grown: Reset before presenting this again.

## Demo

**1. Vulnerable.** Sign in to the back office in the Victim pane. The customer name:

```victim
admin
```

and the password:

```victim
nordvik-admin-demo-only
```

The back office's header links **Messaging costs**:

```victim-link
messaging
```

"0 messages · 0.00 SEK": nothing texted this month. Now the attacker, with no account at all, asks for Erik's sign-in
code, 250 times:

```attacker-terminal
for i in $(seq 250); do curl -s -o /dev/null -w '%{http_code}\n' -X POST http://portal:3000/v/sms-cost-amplification/vulnerable/api/sign-in/sms -H 'content-type: application/json' -d '{"customer":"erik.lund"}'; done > ~/codes.txt; sort ~/codes.txt | uniq -c
```

`250 202`: every request accepted, every one a text to Erik's phone. The trace strip shows `sms: customer=erik.lund →
sent` for each of them. The bill again:

```victim-link
messaging
```

"250 messages · 222.50 SEK", all of it to Erik Lund's number. A few seconds of `curl` and Nordvik pays for it; at a
real provider's international rates, or with a loop that never stops, it is a lot more. Erik's phone buzzed 250
times.

**2. Naive fix.** Switch to *Naive fix* (press `2`) and sign in to the back office again:

```victim
admin
```

```victim
nordvik-admin-demo-only
```

The same loop:

```attacker-terminal
for i in $(seq 250); do curl -s -o /dev/null -w '%{http_code}\n' -X POST http://portal:3000/v/sms-cost-amplification/naive/api/sign-in/sms -H 'content-type: application/json' -d '{"customer":"erik.lund"}'; done > ~/codes.txt; sort ~/codes.txt | uniq -c
```

`5 202`, `245 429`: Naive allows five codes a minute from one client address, and the rest are "Too many codes
requested. Try again later." But the client address is `req.ip`, and Naive has told Express to trust the
`X-Forwarded-For` header. The loop writes a new one in every request:

```attacker-terminal
for i in $(seq 250); do curl -s -o /dev/null -w '%{http_code}\n' -X POST http://portal:3000/v/sms-cost-amplification/naive/api/sign-in/sms -H 'content-type: application/json' -H "X-Forwarded-For: 10.0.0.$i" -d '{"customer":"erik.lund"}'; done > ~/codes.txt; sort ~/codes.txt | uniq -c
```

`250 202`. Each request is a "new client", so each one passes the limit. The bill:

```victim-link
messaging
```

"255 messages · 226.95 SEK": the five from the plain loop and 250 from the forged addresses.

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in:

```victim
admin
```

```victim
nordvik-admin-demo-only
```

The plain loop:

```attacker-terminal
for i in $(seq 250); do curl -s -o /dev/null -w '%{http_code}\n' -X POST http://portal:3000/v/sms-cost-amplification/fixed/api/sign-in/sms -H 'content-type: application/json' -d '{"customer":"erik.lund"}'; done > ~/codes.txt; sort ~/codes.txt | uniq -c
```

`3 202`, `247 429`: three codes for Erik in 15 minutes, then no more. And the forged addresses:

```attacker-terminal
for i in $(seq 250); do curl -s -o /dev/null -w '%{http_code}\n' -X POST http://portal:3000/v/sms-cost-amplification/fixed/api/sign-in/sms -H 'content-type: application/json' -H "X-Forwarded-For: 10.0.0.$i" -d '{"customer":"erik.lund"}'; done > ~/codes.txt; sort ~/codes.txt | uniq -c
```

`250 429`: Fixed doesn't read the header, and Erik's three are spent. The bill:

```victim-link
messaging
```

"3 messages · 2.67 SEK": what Erik could have asked for himself.

## Why

Every request for a code runs the mode's policy, `mayText`, before the portal texts anything. The vulnerable policy
answers yes to everything:

```ts
export const policy: SmsPolicy = {
  // Codes are cheap, and customers who don't get one call support.
  mayText: async () => true,
};
```

The comment is the reasoning: a code is cheap, and a missing one is a support call. That is true of one code. The API
doesn't sell one code, it sells as many as anyone asks for, signed out, and each is billed to Nordvik and lands on a
customer's phone. The cost of an endpoint is the cost of one call times the number of calls the caller chooses.

The naive policy counts, but it counts the wrong thing:

```ts
api.set("trust proxy", true);
mayText: async ({ client }, sent) => (await sent.byClient(client, 1)) < 5,
```

Five codes a minute per client address. The `client` is `req.ip` as the API's Express app reads it, the value the
portal records with each request. With `trust proxy` set to `true`, Express takes `req.ip` from the left-most
`X-Forwarded-For` value, which the caller writes. A limit keyed on something the attacker chooses is no limit: a new
header value is a new client. Even an honest client address would only slow a botnet, and the thing being spent isn't
per address anyway: it is texts to one customer, and money from one budget.

## Fix

The fixed policy limits what the money is spent on, and counts it on the server:

```ts
const PER_CUSTOMER = 3;
const PER_CLIENT = 10;
const WINDOW_MINUTES = 15;
const DAILY_BUDGET = 20;
mayText: async ({ customer, client }, sent) =>
  (await sent.byCustomer(customer, WINDOW_MINUTES)) < PER_CUSTOMER &&
  (await sent.byClient(client, WINDOW_MINUTES)) < PER_CLIENT &&
  (await sent.today()) < DAILY_BUDGET,
```

- **Per customer:** at most three codes in 15 minutes for a name, whoever asks and from wherever. Erik can still sign
  in; nobody can flood his phone. A made-up name is counted the same way and gets its 429 after three too, so the limit
  doesn't tell an attacker which names are customers.
- **Per connection:** at most ten requests in 15 minutes from one address, whatever names they ask for. Fixed sets no
  `trust proxy`, so `client` is the connection's own address, not a header: one caller can't spend the day's budget
  alone.
- **A daily budget:** at most 20 requests a day for the whole feature. Spread the loop over every customer and the bill
  still stops at 20 × 0.89 SEK. The budget trades availability for cost: once it is spent, nobody signs in by text until
  tomorrow, so a real one would alert someone and leave the password sign-in open, and the provider's own spending cap
  is the last line behind it.

The check and the record of each request run in one short transaction under a lock for the mode, so parallel requests
can't race past the limit; the text itself goes out after the answer, with no database connection waiting on the
provider, and when the portal's own queue of texts is full every request gets the same 503, whatever the name. The same
plumbing, in every mode, caps the tries at a code: a code works only once its text has gone out, five tries per code
and ten failed tries per customer an hour over all their codes, so a flood of codes is no way to guess one either.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- An API call that costs money (a text, an email, a paid lookup, compute) needs a limit on how often it can be made,
  sized to what one honest user needs.
- Limit by what is being spent: per customer, per recipient, and a budget for the feature as a whole.
- Never key a limit on something the caller writes, like `X-Forwarded-For`, unless a proxy you control sets it.
- Weakness: [CWE-770: Allocation of Resources Without Limits or Throttling](https://cwe.mitre.org/data/definitions/770.html).
- Further reading: the [OWASP Denial of Service Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Denial_of_Service_Cheat_Sheet.html)
  and [API4:2023 Unrestricted Resource Consumption](https://owasp.org/API-Security/editions/2023/en/0xa4-unrestricted-resource-consumption/).
