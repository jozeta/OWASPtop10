---
id: md5-unsalted
category: A02
vulnerability: Password storage
title: The password table is cracked in a second
target: shop
entry: login
modes: vulnerable, naive, fixed
order: 20
cwe: CWE-916
severity: 4
severity_reason: A stolen table gives most customers' plaintext passwords within seconds
summary-vulnerability: Passwords are stored as plain `md5(password)`: no salt, so equal passwords share a hash, and MD5 is built to be fast.
summary-exploit: The UNION search dumps the hashes, John cracks six accounts from a wordlist in seconds, and the attacker signs in as Erik.
summary-fix: argon2id over an HMAC pepper, with a random salt per row: each guess is costly and no two rows share a hash.
guide-3-highlight: lingonberry-2021
guide-6-highlight: Welcome back, erik.lund
guide-5-field: customer
guide-6-field: secret
guide-6-submit: default
copy: 6
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
source: shop/src/variants/md5-unsalted
---

## What

A site never needs to keep a customer's password, only to recognise it again. So it stores a **hash**:
the output of a one-way function. At sign-in it hashes what was typed and compares. The hash cannot be
turned back into the password. But an attacker does not turn it back: they **guess**. They hash every
word of a list and see which hash matches. How many guesses a second the attacker gets decides what a
stolen table is worth.

The breach is not this lesson's. The shop's search page is the injectable one from A03, and its UNION
query already reads any table, so the attacker has the shop's password table. This lesson is about what
that stolen table is worth, and that is decided by one thing the developer chose: **how the passwords
were hashed**.

The shop stores `md5(password)`: a single, unsalted, very fast hash. The Demo shows the dump in the shop's
own search results, then cracks it on the attacker's box with **John the Ripper**.

## Demo

The dump goes into a file for John on the attacker box with one helper. Every John run below is limited to
one core (`OMP_NUM_THREADS=1`), so the speed it prints is the cost per core, and each mode has its own
pot file for the cracks.

**1. Vulnerable.** The attacker has the shop's search page, and the A03 UNION query asks it for the
password table: a name, and in the description column each customer's stored hash. Open it in the
Victim pane:

```victim-link
search?q=x' UNION SELECT username, 0, password_hash FROM nordvik_a02.password_store WHERE scope = 'md5-unsalted/vulnerable' -- -
```

Nine rows in the shop's own results table: eight customers and the stock room's `lager.1`. Look at
`maja.ek` and `lager.1`: **the same hash**, because it is the same password, and the hash has nothing in it
that tells them apart. The attacker's box reads the same page and writes the rows in the format John reads:

```attacker-terminal
/opt/tools/john-dump.py md5-unsalted/vulnerable
```

Now the guesses: a list of 100 common passwords, hashed with MD5 one after the other.

```attacker-terminal
OMP_NUM_THREADS=1 john --format=raw-md5 --wordlist=/opt/wordlists/a02-passwords.txt --pot=~/md5-unsalted-vulnerable.pot ~/md5-unsalted-vulnerable.txt
```

John loads eight hashes, not nine (two rows are equal), and prints `5g`: five hashes, but six
accounts, `maja.ek` and `lager.1` with one guess between them (`john --show` lists all six). `nils.strand`,
`ida.sund` and `admin` have passwords that are on no list, and stay safe against this one. The attacker
signs in to the shop as Erik, in the Victim pane, with his cracked password. The sign-in page:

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

"Welcome back, erik.lund": his own account page, his orders, from a table of hashes and a list of words.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The developer has heard about **salts**: each user
gets a random value, stored beside the hash, mixed in before hashing: `md5(salt + password)`. The same
dump now:

```victim-link
search?q=x' UNION SELECT username, 0, password_hash FROM nordvik_a02.password_store WHERE scope = 'md5-unsalted/naive' -- -
```

Every row is `<salt>$<hash>`, and `maja.ek` and `lager.1` no longer match. The helper writes the rows in
John's format for salted MD5:

```attacker-terminal
/opt/tools/john-dump.py md5-unsalted/naive
```

The plain attack, with the same list and the same format as before, finds nothing:

```attacker-terminal
OMP_NUM_THREADS=1 john --format=raw-md5 --wordlist=/opt/wordlists/a02-passwords.txt --pot=~/md5-unsalted-naive.pot ~/md5-unsalted-naive.txt
```

`No password hashes loaded`: the lines are not plain MD5 any more. But the salt sits in the table
beside the hash, so John is told how it was mixed in (`dynamic_4` is `md5(salt + password)`):

```attacker-terminal
OMP_NUM_THREADS=1 john --format=dynamic_4 --wordlist=/opt/wordlists/a02-passwords.txt --pot=~/md5-unsalted-naive.pot ~/md5-unsalted-naive.txt
```

The same six. A salt stops two equal passwords from looking equal, and it stops one precomputed table
from serving every user. It does not slow one guess down by a microsecond.

**3. Fixed.** Switch to *Fixed* (press `3`). The same dump:

```victim-link
search?q=x' UNION SELECT username, 0, password_hash FROM nordvik_a02.password_store WHERE scope = 'md5-unsalted/fixed' -- -
```

Each row is an argon2id string with its own salt and its cost parameters in the open
(`m=19456,t=2,p=1`). The attacker writes the dump, and lets John try for ten seconds:

```attacker-terminal
/opt/tools/john-dump.py md5-unsalted/fixed
```

```attacker-terminal
OMP_NUM_THREADS=1 john --format=argon2 --max-run-time=10 --wordlist=/opt/wordlists/a02-passwords.txt --pot=~/md5-unsalted-fixed.pot ~/md5-unsalted-fixed.txt
```

`0g`: nothing cracked, and the speed John prints is the point: about **85 guesses a second** on one core
(`c/s`, the last figure of its status line; it varies with the host). The same core makes tens of millions of
MD5 guesses a second, so each guess here costs hundreds of thousands of times more. A cracking rig multiplies
the rate by its cores, but not the memory each guess needs, and it still has no pepper to put in.

## Why

The shop hashes with one call, MD5, and the stored value is that hash and nothing else:

```ts
hash: async (password) => md5hex(password),
```

and signing in hashes what was typed and compares it with `===`:

```ts
verify: async (password, stored) => md5hex(password) === stored,
```

- **No salt.** The function has no per-user input, so the same password is the same hash in every row
  (`maja.ek` and `lager.1`), and one table of precomputed hashes would serve every site that does this.
- **A fast hash.** MD5 was built to hash data quickly. That is a virtue for a checksum and the flaw for a
  password: a laptop makes tens of millions of guesses a second, so a wordlist is done before the cursor
  blinks.

The naive fix adds a salt and nothing else:

```ts
const salt = randomBytes(8).toString("hex");
return `${salt}$${md5hex(salt + password)}`;
```

- The salt is read from the table and fed to the cracker, as a signing-in user's check does it. The
  hash underneath is still MD5, still one fast call, so the same wordlist cracks the same rows.

## Fix

`fixed.ts` makes each guess expensive, with a hash built for passwords, **argon2id**, with the cost in
its parameters:

```ts
const ARGON2 = { parallelism: 1, tagLength: 32, memory: 19456, passes: 2 } as const;
```

and a pepper, a secret that never enters the database:

```ts
const derive = (password: string, salt: Buffer): Promise<Buffer> => argon2id("argon2id", { message: createHmac("sha256", PEPPER).update(password).digest(), nonce: salt, ...ARGON2 });
```

- **argon2id** needs 19 MiB of memory and two passes for every single guess. A guess is no longer a
  microsecond, it is tens of milliseconds, and the memory stops a graphics card from running
  thousands of guesses in parallel. Those parameters are the Password Storage Cheat Sheet's first choice.
- **A random 16-byte salt per row**, stored with the hash in the standard PHC string
  (`$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>`), so equal passwords differ and the cost is read from
  the row itself.
- **A pepper.** The input to argon2id is `HMAC-SHA-256(pepper, password)`, where the pepper is 32 random
  bytes the application holds in memory (in a real system, a secrets manager or an HSM). A thief with only
  the database cannot even start guessing: John's `argon2` format has no pepper to feed it. Honest limit:
  an attacker who also takes the application's memory or its secret store has the pepper too, and then
  the argon2id cost is what is left.
- **A constant-time comparison**, `timingSafeEqual`, so the answer does not leak how many bytes matched.
- The third layer is not in this code: a **breached-password check** when the customer picks a
  password, so `lingonberry-2021` is refused on the day it is chosen.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Store a slow, salted, password-hashing function's output, never a fast hash: argon2id with at least
  19 MiB, 2 passes and 1 lane, or scrypt, bcrypt or PBKDF2 when argon2id is not available.
- A salt makes equal passwords differ; it does not make guessing slower. Cost does.
- A pepper kept outside the database makes a stolen table useless on its own. It does not replace the
  cost, and it must be stored where the database dump does not reach.
- Block the weak passwords at sign-up. A wordlist cracks the ones that are on it, whatever the hash.
- Weakness: [CWE-916: Use of Password Hash With Insufficient Computational Effort](https://cwe.mitre.org/data/definitions/916.html).
- Further reading: the [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).
