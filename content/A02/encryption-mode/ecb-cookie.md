---
id: ecb-prefs-cookie
category: A02
vulnerability: Encryption mode
title: Cookie blocks cut and pasted into the back office
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 40
cwe: CWE-327
severity: 4
severity_reason: Any customer forges an admin role from their own cookie and opens the back office
guide-6-highlight: erik.lund@nordvik.example
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-7-field: customer
guide-8-field: secret
guide-8-submit: default
guide-11-field: customer
guide-12-field: secret
guide-12-submit: default
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html
source: portal/src/variants/ecb-prefs-cookie
summary-vulnerability: The preferences cookie carries the role in AES-ECB: every 16-byte block is encrypted on its own, so blocks can be cut and pasted.
summary-exploit: Anna saves display names that line up `&role=` and `admin` on block edges, joins the blocks, and her pasted cookie opens the back office.
summary-fix: Fixed seals the cookie with AES-256-GCM, whose tag refuses any changed byte, and takes the back office role from the session alone.
---

## What

The portal's **Preferences** page stores a display name and a language in a cookie, `nordvik_prefs`. To
save a database lookup, the cookie also holds the customer's role, and the back office reads the role
from it. The developers' reasoning: "It is encrypted. Nobody can change it."

Encryption hides what a cookie says. It does not stop anyone changing it. How much of the plaintext's
structure leaks through, and whether changed bytes are noticed, depends on the **mode** the block cipher
runs in. AES encrypts 16 bytes at a time, and Anna's cookie, before it is encrypted, is:

```text
v=1&user=anna.berg&lang=sv&name=Anna Berg&role=customer
```

In blocks of 16 bytes, `v=1&user=anna.be` and `rg&lang=sv&name=` are blocks 0 and 1, her display name
starts block 2, and `&role=customer` comes last. Anna is a customer, and she can type any display
name she likes. The key is random at every start of the portal: none of the attacks need it.

## Demo

The Victim pane is the attacker's own browser here, and the attacker is Anna. The terminal saves her
preferences through the same form, with Anna's own session, because that puts the cookie where it can be
cut. Every display name below is plain text Anna could type into the Preferences form herself.

**1. Vulnerable.** The cookie is AES-128 in ECB mode. Anna signs in in the Victim pane first:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

In the terminal she signs in too, saves a display name of 32 `A`s and splits the cookie into its blocks:

```attacker-terminal
curl -s -o /dev/null -c ~/vulnerable.jar -d customer=anna.berg -d secret=midsommar-pole-7 http://10.68.0.12:3000/v/ecb-prefs-cookie/vulnerable/login && curl -s -o /dev/null -b ~/vulnerable.jar -c ~/vulnerable.jar -d name=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA -d lang=sv http://10.68.0.12:3000/v/ecb-prefs-cookie/vulnerable/preferences && /opt/tools/ecb-blocks.py split ~/vulnerable.jar
```

Block 3 reads `= block 2`: 16 `A`s went in twice, and the same 16 bytes came out twice. ECB encrypts every
block on its own, with the same key, so equal plaintext blocks are equal ciphertext blocks, wherever they
are. A block is a piece that can be moved.

So Anna builds the cookie she wants from pieces. A name of 10 `A`s ends block 2 exactly with `&role=`:

```attacker-terminal
curl -s -o /dev/null -b ~/vulnerable.jar -c ~/vulnerable.jar -d name=AAAAAAAAAA -d lang=sv http://10.68.0.12:3000/v/ecb-prefs-cookie/vulnerable/preferences && C1=$(/opt/tools/ecb-blocks.py cookie ~/vulnerable.jar) && /opt/tools/ecb-blocks.py split $C1
```

A name of `admin`, eleven spaces and `xx` makes block 2 `admin` plus eleven spaces and leaves block 4 as
pure padding. Anna saves it, then joins blocks 0 to 2 of the first cookie, block 2 of the second and its
padding block, and hands the result to her browser:

```attacker-terminal
curl -s -o /dev/null -b ~/vulnerable.jar -c ~/vulnerable.jar --data-urlencode 'name=admin           xx' -d lang=sv http://10.68.0.12:3000/v/ecb-prefs-cookie/vulnerable/preferences && C2=$(/opt/tools/ecb-blocks.py cookie ~/vulnerable.jar) && /opt/tools/ecb-blocks.py join $C1:0-2 $C2:2 $C2:4 | /opt/tools/use-cookie.py ecb-prefs-cookie/vulnerable
```

The new cookie decrypts to `…&name=AAAAAAAAAA&role=admin` and eleven spaces, which the portal trims. The
attacker's page sets it and opens the back office:

```attacker-web
phish/use-cookie-ecb-prefs-cookie
```

The back office, "Hello, AAAAAAAAAA", with the customer list. The trace strip shows
`prefs cookie: AES-128-ECB, decrypted role=admin`.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The developer reads that ECB is bad and switches to
AES-128-CBC with a random IV per cookie: each block is mixed with the one before it, so no two blocks
repeat, and the same splice decrypts to garbage. Anna signs in in the Victim pane:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

CBC still does not notice a change. Flipping a bit in one ciphertext block flips the same bit in the
next block's plaintext. With a name of 16 `A`s, the last block is exactly `&role=customer`, so Anna flips
the block before it to turn that into `&role=admin`:

```attacker-terminal
curl -s -o /dev/null -c ~/naive.jar -d customer=anna.berg -d secret=midsommar-pole-7 http://10.68.0.12:3000/v/ecb-prefs-cookie/naive/login && curl -s -o /dev/null -b ~/naive.jar -c ~/naive.jar -d name=AAAAAAAAAAAAAAAA -d lang=sv http://10.68.0.12:3000/v/ecb-prefs-cookie/naive/preferences && /opt/tools/ecb-blocks.py flip ~/naive.jar --from '&role=customer' --to '&role=admin' | /opt/tools/use-cookie.py ecb-prefs-cookie/naive
```

```attacker-web
phish/use-cookie-ecb-prefs-cookie
```

The back office again. Its greeting is the side effect: the block that took the flip was the display
name, and it decrypts to noise. The role, one block later, says exactly what Anna asked for.

**3. Fixed.** Switch to *Fixed* (press `3`). The cookie is sealed with AES-256-GCM. Anna signs in:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

and tries the same flip:

```attacker-terminal
curl -s -o /dev/null -c ~/fixed.jar -d customer=anna.berg -d secret=midsommar-pole-7 http://10.68.0.12:3000/v/ecb-prefs-cookie/fixed/login && curl -s -o /dev/null -b ~/fixed.jar -c ~/fixed.jar -H 'Origin: http://127.0.0.1:8082' -d name=AAAAAAAAAAAAAAAA -d lang=sv http://10.68.0.12:3000/v/ecb-prefs-cookie/fixed/preferences && /opt/tools/ecb-blocks.py flip ~/fixed.jar --from '&role=customer' --to '&role=admin' | /opt/tools/use-cookie.py ecb-prefs-cookie/fixed
```

The helper warns that a GCM cookie is not whole blocks (a nonce, the ciphertext and a tag) and flips the
bytes before the tag anyway.

```attacker-web
phish/use-cookie-ecb-prefs-cookie
```

No back office: Anna's Preferences, "Hello, Anna Berg", the defaults. The trace strip shows
`fixed: prefs cookie failed authentication → defaults`. Her own preferences still work: a name she saves
here is kept.

## Why

The cookie's cipher is AES in ECB mode:

```ts
const c = createCipheriv("aes-128-ecb", KEY, null); // nosemgrep -- intentional demo vulnerability
```

- **ECB has no IV and no chaining.** Each 16-byte block is encrypted alone, so equal blocks give equal
  ciphertext and any block can be moved, dropped or repeated without the decryption noticing.
- **Nothing authenticates the cookie.** Decryption only checks the padding, so any well-formed sequence of
  blocks is accepted, and the back office trusts whatever role it reads.

The naive fix changes the mode, not the missing check:

```ts
const c = createCipheriv("aes-128-cbc", KEY, iv); // nosemgrep -- intentional demo vulnerability
```

- **CBC hides patterns, not changes.** A random IV makes the same cookie encrypt differently every time,
  but plaintext block `n` is the decryption of ciphertext block `n` XOR ciphertext block `n - 1`. Whoever
  knows block `n`'s plaintext chooses it by changing block `n - 1`, at the cost of garbling that block.
- Encryption without integrity is the flaw in both modes. The key never had to be known.

## Fix

`fixed.ts` seals the cookie with AES-256-GCM, authenticated encryption:

```ts
const c = createCipheriv("aes-256-gcm", KEY, iv, { authTagLength: TAG_BYTES });
c.setAAD(AAD);
d.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
```

and it decides the back office role on the session alone:

```ts
export const roleOf: RoleSource = (session) => session;
```

- **An authentication tag over every byte.** GCM computes a 16-byte tag over the ciphertext and the
  additional data. A flipped bit or a pasted block fails `final()`, and the
  portal answers with the default preferences, never an error page (no padding oracle either).
- **A random 96-bit nonce per cookie** (`randomBytes(12)`), never reused with the same key, and a 256-bit key
  that is random at start and never leaves the process.
- **The additional data names the scope** (`ecb-prefs-cookie/fixed`), so a cookie sealed for another
  purpose does not open here even where a key is shared (here each mode also has its own key).
- **The role comes from the session, not the cookie** (the `roleOf` line above; Vulnerable and Naive return the cookie's role instead). The server already knows it from the sign-in, so the
  back office ignores any `role` in the cookie, even a validly sealed one. The cookie keeps the name and the
  language. Fixed does both: the tag catches tampering, and nothing on authority is read from what travels.
  Encrypt or sign what has to travel, and decide on authority from the server's own records. The portal
  also refuses the Preferences POST without its own `Origin`, which is why the fence above sends one. The fence writes the portal's default address, `http://127.0.0.1:8082`: with another `PORTAL_PORT`, change the `Origin` in it.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Encryption is not integrity. ECB leaks equal blocks and lets them be moved; CBC lets bits be flipped;
  neither notices.
- Use an AEAD mode (AES-GCM, ChaCha20-Poly1305) or encrypt-then-MAC, through a vetted library, with a
  random nonce per message and the context as additional data.
- Don't put authority (a role, a price, a user id) in a client-held value at all when the server can look
  it up.
- Weakness: [CWE-327: Use of a Broken or Risky Cryptographic Algorithm](https://cwe.mitre.org/data/definitions/327.html).
- Further reading: the [OWASP Cryptographic Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html).
