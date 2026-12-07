---
id: random-share-link
category: A02
vulnerability: Insecure randomness
title: Share links from a predictable generator
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 80
cwe: CWE-338
severity: 3
severity_reason: A customer who makes a few share links of their own can open the invoices other customers share
summary-vulnerability: Share links are made from `Math.random()`, whose internal state can be solved from a few of its outputs.
summary-exploit: Anna collects five of her own links, z3 solves the generator, and she opens Erik's next link, his shared invoice.
summary-fix: Links come from `crypto.randomBytes(16)` and only a hash is stored, so there is nothing to predict or guess.
guide-2-highlight: Erik's next share link:
guide-5-highlight: NV-2021-0187 · Erik Lund
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html#secure-random-number-generation
source: portal/src/variants/random-share-link
---

## What

Every row of the portal's **My invoices** has a **Share** button, "Share with your accountant". It makes a
public link to that one invoice: anyone who has the link sees the invoice without signing in. Nothing guards
the link but its **token**, the last part of the address, so the whole feature rests on one assumption:
nobody can guess a token they were not given.

A token is only as unguessable as the generator that made it. `Math.random()` is built to be fast and evenly
spread, not to keep secrets: V8 runs xorshift128+, 128 bits of state, and every number it returns shows 53 of
them. The attacker is Anna, an ordinary customer. She can make as many links of her own as she likes, and
each one is a sample of the generator. Erik, another customer, will share his latest invoice with his
accountant in a moment.

## Demo

The Victim pane is the attacker's own browser here, and the attacker is Anna. Erik's invoice is
NV-2021-0187; Anna shares her own NV-2021-0192. If you have run this lesson since the portal started, press
**Reset** first: the prediction assumes Anna's links are the first the portal makes.

**1. Vulnerable.** Anna signs in from the terminal and shares her invoice five times, keeping the five
tokens in `$T`:

```attacker-terminal
curl -s -o /dev/null -c ~/vulnerable.jar -d customer=anna.berg -d secret=midsommar-pole-7 http://10.68.0.12:3000/v/random-share-link/vulnerable/login && T=$(for i in 1 2 3 4 5; do curl -s -b ~/vulnerable.jar -X POST http://10.68.0.12:3000/v/random-share-link/vulnerable/invoices/NV-2021-0192/share | grep -o 'share/[^"<]*' | cut -d/ -f2; done) && echo $T
```

Five hex strings of up to 14 digits. `v8-random.py` hands them to the z3 solver, which finds the generator's
state, and runs it forward. Erik has not shared anything yet:

```attacker-terminal
P=$(/opt/tools/v8-random.py $T | head -1) && [ -n "$P" ] && echo "Erik's next share link: share/$P"
```

Now Erik shares his invoice:

```victim-bot
erik-shares-invoice
```

The trace strip shows the portal's note for it, `share link from Math.random():` and his token: the same one
the terminal printed before he pressed the button. Anna opens it in her browser:

```attacker-terminal
/opt/tools/use-cookie.py random-share-link/vulnerable $P
```

```attacker-web
phish/use-cookie-random-share-link
```

**Shared invoice NV-2021-0187 · Erik Lund**, his name and the amount, and the trace strip adds
`share link opened`.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The developer swaps in Node's secure generator,
`crypto.randomBytes`, but keeps the links short enough for an accountant to type. The same five shares, then
the predictor:

```attacker-terminal
curl -s -o /dev/null -c ~/naive.jar -d customer=anna.berg -d secret=midsommar-pole-7 http://10.68.0.12:3000/v/random-share-link/naive/login && T=$(for i in 1 2 3 4 5; do curl -s -b ~/naive.jar -X POST http://10.68.0.12:3000/v/random-share-link/naive/invoices/NV-2021-0192/share | grep -o 'share/[^"<]*' | cut -d/ -f2; done) && echo $T && /opt/tools/v8-random.py $T
```

`no state found`: four hex digits are not `Math.random()`, and nothing in them predicts the next. Erik shares:

```victim-bot
erik-shares-invoice
```

His token is on the trace strip, four hex digits. There are only 65 536 of those, so Anna asks for all of
them. `ffuf` tries every one, keeps the page that names Erik, and hands the token to her browser:

```attacker-terminal
ffuf -s -w /opt/wordlists/hex4.txt -u http://10.68.0.12:3000/v/random-share-link/naive/share/FUZZ -mr 'Erik Lund' | /opt/tools/use-cookie.py random-share-link/naive
```

Well under a minute, and the token it found is the one on the trace strip:

```attacker-web
phish/use-cookie-random-share-link
```

Erik's shared invoice again. A secure generator does not help when it is asked for 16 bits.

**3. Fixed.** Switch to *Fixed* (press `3`). The same five shares and the predictor:

```attacker-terminal
curl -s -o /dev/null -c ~/fixed.jar -d customer=anna.berg -d secret=midsommar-pole-7 http://10.68.0.12:3000/v/random-share-link/fixed/login && T=$(for i in 1 2 3 4 5; do curl -s -b ~/fixed.jar -X POST -H 'Origin: http://127.0.0.1:8082' http://10.68.0.12:3000/v/random-share-link/fixed/invoices/NV-2021-0192/share | grep -o 'share/[^"<]*' | cut -d/ -f2; done) && echo $T && /opt/tools/v8-random.py $T
```

Five 22-character tokens, and `no state found`. Erik shares:

```victim-bot
erik-shares-invoice
```

The trace strip shows that a link was issued, `share link issued (randomBytes(16), token not logged)`, and never the token: the feature still works, and Erik's own page shows his 22-character link. The same sweep:

```attacker-terminal
ffuf -s -w /opt/wordlists/hex4.txt -u http://10.68.0.12:3000/v/random-share-link/fixed/share/FUZZ -mr 'Erik Lund' | /opt/tools/use-cookie.py random-share-link/fixed
```

`Nothing to stash`: not one of the 65 536 guesses is a link, and 128 random bits are far beyond any list.

## Why

The token is one line, and it comes from `Math.random()`:

```ts
export const makeNext = (): TokenSource => vm.runInNewContext("() => Math.random().toString(16).slice(2)") as TokenSource; // nosemgrep -- intentional demo vulnerability
```

- **`Math.random()` is not a secret.** xorshift128+ is a few shifts and XORs. Its output is a function of its
  state, and the state can be solved from a handful of outputs: five tokens give z3 265 bits of equations
  for 128 unknown bits. From then on, every token it hands anyone is known in advance.
- **The attacker samples it for free.** Anna needs no access to Erik's account: her own links come from the
  same generator, one after the other, and his is next. (The lab gives the generator its own context, so
  nothing else in the portal draws from it; a busy server only makes the attacker try a few neighbours.)
- A secure seed does not make a Mersenne Twister secure either: any generator that is not built for secrets
  can be cloned from its output.

The naive fix uses the right generator for too few bits:

```ts
export const makeNext = (): TokenSource => () => randomBytes(2).toString("hex"); // nosemgrep -- intentional demo vulnerability
```

- **Unpredictable is not unguessable.** Two bytes are 65 536 links; a list of all of them is 320 KB, and the
  portal answers each guess at once. Entropy, not the generator's name, decides how long a token lasts
  ([CWE-331](https://cwe.mitre.org/data/definitions/331.html)).

## Fix

`fixed.ts` asks the system's secure generator for 16 bytes, and keeps only a hash of the token:

```ts
export const makeNext = (): TokenSource => () => randomBytes(16).toString("base64url");
```

```ts
export const store: ShareStore = { key: sha256hex, source: "randomBytes(16)", ttlDays: 7, logTokens: false };
```

- **128 bits from `crypto.randomBytes`**, the operating system's cryptographic generator: nothing to solve,
  and too many values to try. `base64url` keeps the link short (22 characters) and safe in an address.
- **The table keeps the token's SHA-256.** A copy of the table, a backup or a log of its queries opens no link.
  A plain hash is enough here, because the token itself is random; passwords are another matter.
- **Links expire after 7 days.** The accountant needs the invoice this week, not forever.
- **The token is never logged.** Vulnerable and Naive write each link to the trace so the lesson can show it; Fixed notes only that one was issued or opened, because a log that holds a live link is a copy of the secret. The portal also refuses this POST without its own `Origin`, which is why the Fixed fence sends one. The fence writes the portal's default address, `http://127.0.0.1:8082`: with another `PORTAL_PORT`, change the `Origin` in it.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Tokens that grant access (share links, reset links, session ids, API keys) come from a cryptographic
  generator: `crypto.randomBytes` or `crypto.randomUUID` in Node, `secrets` in Python, never `Math.random()`.
- Ask for enough of it: 128 bits or more. A secure generator for a short token is a guessable token.
- Store a hash of the token, give it an expiry, and let the owner revoke it.
- Weakness: [CWE-338: Use of Cryptographically Weak Pseudo-Random Number Generator](https://cwe.mitre.org/data/definitions/338.html).
- Further reading: the [OWASP Cryptographic Storage Cheat Sheet, Secure Random Number Generation](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html#secure-random-number-generation).
