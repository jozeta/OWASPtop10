---
id: sha1-static-salt
category: A02
vulnerability: Password storage
title: One salt for everyone, then too few rounds
target: shop
entry: login
modes: vulnerable, naive, fixed
order: 30
cwe: CWE-760
severity: 4
severity_reason: A stolen table gives most customers' plaintext passwords within seconds, even with a salt
summary-vulnerability: Passwords are stored as `sha1("nordvik" + password)`: one salt for every row, and a hash that is fast to guess.
summary-exploit: The UNION search dumps the hashes, John cracks them with the salt and a wordlist, and the attacker signs in as Erik.
summary-fix: argon2id over an HMAC pepper, with a random salt per row: each guess is costly and no two rows share a hash.
guide-3-highlight: lingonberry-2021
guide-6-highlight: Welcome back, erik.lund
guide-5-field: customer
guide-6-field: secret
guide-6-submit: default
copy: 6
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
source: shop/src/variants/sha1-static-salt
---

## What

The last lesson ended with a half-measure: a **salt**. This shop has heard of salts too. It mixes the word
`nordvik` in front of every password before hashing it with SHA-1. A salt is a good idea, but this one is the
same for every customer, and it sits in the source code of the shop, which is not secret for long. And
the hash is still one fast call.

The breach is not this lesson's. The shop's search page is the injectable one from A03, and its UNION
query already reads any table, so the attacker has the shop's password table. This lesson is about what
that stolen table is worth. The shop stores `sha1("nordvik" + password)`.

There is a second twist. The attacker does not know the salt. But the attacker has a shop account of their
own (here, Anna Berg's) and so **knows its password**, and one salt for everyone means her row
gives the salt away: John guesses the salt that turns her password into her hash, from a list of about thirty words.
Then the salt cracks the whole table.

## Demo

Every John run below is limited to one core (`OMP_NUM_THREADS=1`), so the speed it prints is the cost per
core. Each dump fence empties its own pot file, so the demo cracks the same way every time.

**1. Vulnerable.** The attacker has the shop's search page, and the A03 UNION query asks it for the
password table: a name, and in the description column each customer's stored hash. Open it in the
Victim pane:

```victim-link
search?q=x' UNION SELECT username, 0, password_hash FROM nordvik_a02.password_store WHERE scope = 'sha1-static-salt/vulnerable' -- -
```

Nine rows in the shop's own results table: eight customers and the stock room's `lager.1`. Forty hex digits
each, SHA-1, and again `maja.ek` and `lager.1` have **the same hash**: a salt that is the same for everyone
does not tell two equal passwords apart. The attacker knows one password: the one for their own account, Anna's. The helper
writes only Anna's row in John's format `sha1(guess + known password)`, where the guess is the salt, and John
tries a short list of salt guesses (the company name, the shop name and its relatives):

```attacker-terminal
/opt/tools/john-dump.py sha1-static-salt/vulnerable --known anna.berg:midsommar-pole-7 && OMP_NUM_THREADS=1 john --format=dynamic_24 --wordlist=/opt/wordlists/a02-salts.txt --pot=~/sha1-static-salt-vulnerable-salt.pot ~/sha1-static-salt-vulnerable-salt.txt
```

John prints `nordvik` next to `anna.berg`: that is the salt, for everyone. Now the helper writes all nine
rows as `sha1(salt + password)` with it, and John runs the password list against the table:

```attacker-terminal
/opt/tools/john-dump.py sha1-static-salt/vulnerable --salt nordvik && OMP_NUM_THREADS=1 john --format=dynamic_25 --wordlist=/opt/wordlists/a02-passwords.txt --pot=~/sha1-static-salt-vulnerable.pot ~/sha1-static-salt-vulnerable.txt
```

The same six accounts as with plain MD5, `maja.ek` and `lager.1` with one guess between them (John counts
hashes, so it prints five, and `john --show` lists the six accounts). The attacker signs in to the shop as
Erik, in the Victim pane, with his cracked password. The sign-in page:

```victim-link
login
```

The username:

```victim
erik.lund
```

and the password:

```victim
lingonberry-2021
```

"Welcome back, erik.lund": his own account page, from a table of hashes, one known password and a list of words.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The developer has been told that SHA-1 is too fast and
moves to **PBKDF2**, a hash made for passwords, with the same `nordvik` salt: `pbkdf2_sha1$1000$nordvik$<hash>`.
The same dump:

```victim-link
search?q=x' UNION SELECT username, 0, password_hash FROM nordvik_a02.password_store WHERE scope = 'sha1-static-salt/naive' -- -
```

Every row names its scheme, its 1000 rounds and its salt, and `maja.ek` and `lager.1` are still the same row.
The attack that worked a moment ago, with the same list, now finds nothing: the rows are not
`sha1(salt + password)` any more.

```attacker-terminal
/opt/tools/john-dump.py sha1-static-salt/naive && OMP_NUM_THREADS=1 john --format=dynamic_25 --wordlist=/opt/wordlists/a02-passwords.txt --pot=~/sha1-static-salt-naive.pot ~/sha1-static-salt-naive.txt
```

`No password hashes loaded`. But the rows say what they are, and John has a format for it:

```attacker-terminal
OMP_NUM_THREADS=1 john --format=pbkdf2-hmac-sha1 --wordlist=/opt/wordlists/a02-passwords.txt --pot=~/sha1-static-salt-naive.pot ~/sha1-static-salt-naive.txt
```

The same accounts, in seconds. 1000 rounds sound like a lot, and were once enough, but a core makes thousands
of these guesses a second (the next part measures it), and a wordlist of a hundred is over before the status
line appears.

**3. Fixed.** Switch to *Fixed* (press `3`). First the number that explains the difference, measured here on
one core, with the lab's own parameters, by John itself:

```attacker-terminal
/opt/tools/hash-speed.py
```

Four rows: MD5 and SHA-1 at the top, PBKDF2 with 1000 rounds far below them, and
argon2id at the bottom. Now the same dump from Fixed:

```victim-link
search?q=x' UNION SELECT username, 0, password_hash FROM nordvik_a02.password_store WHERE scope = 'sha1-static-salt/fixed' -- -
```

Each row is an argon2id string with its own salt and its cost in the open (`m=19456,t=2,p=1`). The
attacker writes the dump and lets John try for ten seconds:

```attacker-terminal
/opt/tools/john-dump.py sha1-static-salt/fixed && OMP_NUM_THREADS=1 john --format=argon2 --max-run-time=10 --wordlist=/opt/wordlists/a02-passwords.txt --pot=~/sha1-static-salt-fixed.pot ~/sha1-static-salt-fixed.txt
```

`0g`: nothing cracked, and John's speed is the hash-speed table's last row. There is no `nordvik` to find
in Anna's row: her row carries a salt of its own, and the table has no pepper to feed John.

## Why

The shop hashes with one call and one constant, and the stored value is that hash and nothing else:

```ts
const SALT = "nordvik"; // secret-scan:allow
hash: async (password) => sha1hex(SALT + password),
```

and signing in hashes what was typed and compares it with `===`:

```ts
verify: async (password, stored) => sha1hex(SALT + password) === stored, // nosemgrep -- intentional demo vulnerability
```

- **One salt for everyone.** A salt works because it is different for every row: it makes equal passwords
  differ and makes one precomputed table useless against all of them. A salt that is one constant does neither,
  and it is in the source, in the backups and, as the Demo shows, in any row whose password the attacker
  already knows.
- **A fast hash.** SHA-1 is as quick as MD5: tens of millions of guesses a second on one core.

The naive fix swaps the function and keeps the constant:

```ts
const derive = (password: string): string => pbkdf2Sync(password, SALT, ROUNDS, 20, "sha1").toString("hex"); // nosemgrep -- intentional demo vulnerability
```

- **PBKDF2 is the right kind of function, with the wrong cost.** `ROUNDS` is `1000`: the Password Storage
  Cheat Sheet asks for 1 300 000 with HMAC-SHA1 (and 600 000 with SHA-256). The cost is one number, and it
  has to follow the hardware: what was fine in 2000 is a table lookup now.
- **The salt is still `nordvik`.** Equal passwords are still equal rows, so `maja.ek` and `lager.1` still
  crack together.
- PBKDF2 needs almost no memory, so a graphics card runs thousands of guesses in parallel.

## Fix

`fixed.ts` makes each guess expensive and each row its own, with a hash built for passwords, **argon2id**,
and the cost in its parameters:

```ts
const ARGON2 = { parallelism: 1, tagLength: 32, memory: 19456, passes: 2 } as const;
```

and a pepper, a secret that never enters the database:

```ts
const derive = (password: string, salt: Buffer): Promise<Buffer> => argon2id("argon2id", { message: createHmac("sha256", PEPPER).update(password).digest(), nonce: salt, ...ARGON2 });
```

- **argon2id** needs 19 MiB of memory and two passes for every single guess (the cheat sheet's first
  choice: `m=19456,t=2,p=1`). A guess is no longer a microsecond, it is tens of milliseconds, and the memory
  stops a graphics card from running thousands in parallel. The hash-speed table is that sentence as numbers.
- **A random 16-byte salt per row**, in the PHC string beside the cost, so nothing in one row tells you
  anything about another, and Anna's row gives nothing away.
- **A pepper**, `HMAC-SHA-256(pepper, password)` as the input, held only in the application's memory. A thief
  with the table alone has no way to start guessing. Honest limit: an attacker who also takes the
  application's memory or its secret store has the pepper too, and the argon2id cost is what is left.
- **A constant-time comparison**, `timingSafeEqual`, and a **breached-password check** at sign-up as the
  third layer, which is not in this diff.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A salt is per row, random and stored with the hash. One constant for everyone is a name for the
  hash function, not a salt: it hides nothing and separates nothing.
- Anything an attacker can learn from their own row (their own password, a test account) they can
  learn about every row that shares the secret.
- A password-hashing function (argon2id, scrypt, bcrypt, PBKDF2) is only as good as its **cost**. 1000 rounds
  of PBKDF2 stopped the SHA-1 cracker and not John. Read the cheat sheet's current numbers, and raise
  them when the hardware does.
- Measure it: guesses a second per core is the number that tells a stolen table's worth.
- Weakness: [CWE-760: Use of a One-Way Hash with a Predictable Salt](https://cwe.mitre.org/data/definitions/760.html).
- Further reading: the [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).
