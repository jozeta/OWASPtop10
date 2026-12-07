---
id: unsigned-cookie
category: A08
vulnerability: Cookie integrity
title: A role cookie nobody signed
target: shop
entry: login
modes: vulnerable, naive, fixed
order: 10
cwe: CWE-565
severity: 5
severity_reason: Any customer edits one cookie and opens the back office as an administrator
guide-1-why: Anna signs in with her own account: `curl -D -` prints the answer's headers, and `-c` keeps its cookies in a jar. The shop hands her its whole session in one cookie, `nordvik_profile`.
guide-2-why: `jar-cookie.py` takes the cookie from the jar. Its value is plain base64. Decoded, it is her profile as JSON, and the role the back office checks is in it: `"role":"customer"`.
guide-3-why: Anna writes the same JSON with `"role":"admin"`, encodes it again, and hands it to the collector, which keeps it for her own browser.
guide-4-why: The attacker's page sets the edited cookie and opens the back office. Nothing on the server ever made that value, and nothing checks who did: "Back office · Orders", every customer's orders.
guide-5-why: The naive fix added an integrity check. Sign in again in this mode and look at the cookie it sets now.
guide-6-why: The same JSON, then a dot and a hash: the SHA-256 of the base64 part. No key goes into it.
guide-7-why: The plain edit from before, without a hash, for this mode.
guide-8-why: The hash no longer matches the JSON, so the shop refuses the cookie and sends Anna to sign in again: "Please sign in again."
guide-9-why: The same edit with `--sha256`: the tool computes the hash of the new base64 exactly as the shop does. Anyone can, because there is nothing secret in it.
guide-10-why: The hash matches, so the shop takes the cookie, and the role in it: the back office opens again.
guide-11-why: Fixed signs the cookie with a key only the server holds. The cookie now ends in `.k2.` and a 64-digit MAC: the key's id, then HMAC-SHA-256 of the base64.
guide-12-why: The best forgery Anna has: the admin JSON with its SHA-256. She has no key, so she cannot make the MAC.
guide-13-why: Refused: "Please sign in again.", and the trace shows `profile: refused a cookie`. Without the key, no edit of hers carries a MAC the shop accepts.
summary-vulnerability: The shop reads `customer` and `role` from the `nordvik_profile` cookie, which is plain base64 JSON with no signature.
summary-exploit: Anna edits `role` to `admin`, re-encodes the cookie and the shop opens its back office orders for her.
summary-fix: Fixed signs the cookie with HMAC-SHA-256 and checks the tag before it reads any field.
guide-4-highlight: Back office · Orders
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
source: shop/src/variants/unsigned-cookie
---

## What

Nordvik's shop keeps no sessions on the server. When a customer signs in, it writes their **profile** into a
cookie, `nordvik_profile`: their customer name and their **role**, as JSON, in base64. Every page reads the cookie
back, and the back office opens for a profile whose role is `admin`. It is simple and it scales: any server can
read the cookie, and none has to remember anyone.

But a cookie is stored in the browser, and the browser belongs to the customer. Whatever the shop writes there,
the customer can read, edit and send back. If nothing proves the shop wrote the value it gets back, the role in
it is whatever the customer says it is. This is **reliance on a cookie without an integrity check**: data that
decides who you are, trusted because it came back.

The attacker is Anna Berg, an ordinary customer with her own account. Her terminal makes the requests, and the
Victim pane is her own browser.

## Demo

**1. Vulnerable.** Anna signs in, and `curl` prints the headers of the shop's answer:

```attacker-terminal
curl -s -o /dev/null -D - -c ~/unsigned-cookie-vulnerable.jar -d 'customer=anna.berg&secret=midsommar-pole-7' http://10.68.0.11:3000/v/unsigned-cookie/vulnerable/login
```

A `303` to her account, and one cookie, `Set-Cookie: nordvik_profile=eyJjdXN0…; Path=/v/unsigned-cookie/vulnerable/`.
That cookie is the whole session, and `-c` kept it in a jar. She decodes it:

```attacker-terminal
/opt/tools/cookie-json.py decode "$(/opt/tools/jar-cookie.py ~/unsigned-cookie-vulnerable.jar nordvik_profile)"
```

`{"customer":"anna.berg","role":"customer"}`, and nothing else: no signature, no hash. She writes the same JSON with
the role she would like, encodes it, and stashes it with the collector:

```attacker-terminal
/opt/tools/use-cookie.py unsigned-cookie/vulnerable "$(/opt/tools/cookie-json.py encode '{"customer":"anna.berg","role":"admin"}')"
```

Her own page on the collector sets the edited cookie in her browser and opens the shop's back office:

```attacker-web
phish/use-cookie-unsigned-cookie
```

**Back office · Orders**, "Signed in as anna.berg" with the role **admin**, and every customer's orders with their addresses. The
trace strip shows `back office: anna.berg, role admin from the cookie`. The shop never made that cookie; it only
read it.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The team added an integrity check. Sign in again:

```attacker-terminal
curl -s -o /dev/null -D - -c ~/unsigned-cookie-naive.jar -d 'customer=anna.berg&secret=midsommar-pole-7' http://10.68.0.11:3000/v/unsigned-cookie/naive/login
```

The cookie is longer now: the same base64, a dot, and 64 hex digits.

```attacker-terminal
/opt/tools/cookie-json.py decode "$(/opt/tools/jar-cookie.py ~/unsigned-cookie-naive.jar nordvik_profile)"
```

The same JSON, and `hash: 48d1… (SHA-256 of the base64 part, no key)`. The edit from before, without a hash:

```attacker-terminal
/opt/tools/use-cookie.py unsigned-cookie/naive "$(/opt/tools/cookie-json.py encode '{"customer":"anna.berg","role":"admin"}')"
```

```attacker-web
phish/use-cookie-unsigned-cookie
```

The sign-in page: **Please sign in again.** The shop refused the cookie and cleared it. But a SHA-256 has no
secret in it, so Anna computes it herself, exactly as the shop does:

```attacker-terminal
/opt/tools/use-cookie.py unsigned-cookie/naive "$(/opt/tools/cookie-json.py encode '{"customer":"anna.berg","role":"admin"}' --sha256)"
```

```attacker-web
phish/use-cookie-unsigned-cookie
```

**Back office · Orders** again. The check proves the cookie was not damaged in transit; it says nothing about who
wrote it.

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in:

```attacker-terminal
curl -s -o /dev/null -D - -c ~/unsigned-cookie-fixed.jar -d 'customer=anna.berg&secret=midsommar-pole-7' http://10.68.0.11:3000/v/unsigned-cookie/fixed/login
```

The cookie ends in `.k2.` and 64 hex digits: a key id, then an HMAC-SHA-256 of the base64 made with a key that
never leaves the shop. Anna's best forgery is the one that just worked:

```attacker-terminal
/opt/tools/use-cookie.py unsigned-cookie/fixed "$(/opt/tools/cookie-json.py encode '{"customer":"anna.berg","role":"admin"}' --sha256)"
```

```attacker-web
phish/use-cookie-unsigned-cookie
```

**Please sign in again.** The trace shows `profile: refused a cookie`. Without the key there is no MAC to put on
the edited JSON, and her real cookie, the one the shop signed, still opens her own account.

## Why

`vulnerable.ts` reads the profile straight out of the cookie:

```ts
encode: (profile) => toBase64(profile),
decode: (value) => asProfile(fromBase64(value)),
```

- Base64 is an encoding, not a protection. Anyone decodes it, edits it and encodes it again; it only keeps the
  JSON's quotes and braces safe in a cookie header.
- `decode` checks that the value is a well-formed profile, and that is all. Who wrote it, the shop or Anna, it
  cannot tell. The back office then trusts `role` because it came back.

The naive fix appends a hash:

```ts
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
if (rest.length > 0 || hash !== sha256(body)) return null;
```

- A hash with no key is a checksum. It shows that the base64 and the hash belong together, and anyone can make a
  pair that belongs together: the algorithm is public and there is nothing else in it.
- The check catches accidents (a cut or garbled cookie), not an attacker. Calling it an "integrity check" is what
  makes it dangerous: it looks like protection in review.

## Fix

`fixed.ts` signs the cookie with a secret key and checks the signature before reading anything in it:

```ts
const KEYS = [{ kid: "k2", key: randomBytes(32) }, { kid: "k1", key: randomBytes(32) }];
const mac = (key: Buffer, body: string) => createHmac("sha256", key).update(body).digest();
if (!timingSafeEqual(Buffer.from(tag, "hex"), mac(signing.key, body))) return null;
```

- **A MAC, not a hash.** HMAC-SHA-256 mixes a 32-byte secret key into the digest, so only someone holding the key
  can make a valid tag for an edited body. The keys are random at every start and live only in the process; a real
  shop keeps them in a secrets manager.
- **Check first, then parse.** The tag is compared before the JSON is read, with `timingSafeEqual`, so the time a
  comparison takes says nothing about how many bytes matched.
- **A key id for rotation.** New cookies are signed with `k2`; a cookie made with `k1` still verifies until `k1`
  is retired. That is why the id is in the cookie: keys can be changed without signing everyone out at once.
- **Better still: keep the role on the server.** A signed cookie still carries the role to the browser and back,
  and stays valid until it expires even if the role changes. A random session id that points at a server-side
  session, as the rest of the shop uses, carries nothing to forge.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Anything stored in the browser can be read and changed by the person using it. Base64 hides nothing.
- A hash without a key is not an integrity check: anyone recomputes it.
- Sign client-side state with a MAC (HMAC-SHA-256 with a secret key), verify it before use, compare in constant
  time, and put a key id in it so keys can rotate.
- Prefer an opaque session id and keep roles on the server.
- Weakness: [CWE-565: Reliance on Cookies without Validation and Integrity Checking](https://cwe.mitre.org/data/definitions/565.html),
  a kind of [CWE-345: Insufficient Verification of Data Authenticity](https://cwe.mitre.org/data/definitions/345.html).
- Further reading: the [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).
