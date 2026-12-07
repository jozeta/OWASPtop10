---
id: jwt-alg-none
category: A02
vulnerability: JSON Web Tokens
title: A token that says it needs no signature
target: portal
entry: api
modes: vulnerable, naive, fixed
order: 60
cwe: CWE-347
severity: 4
severity_reason: Anyone writes a token for any customer, or for an admin, without knowing a key, and the API reads it as genuine
summary-vulnerability: The verifier runs the check the token's own header names, and `VERIFIERS.none` accepts everything, so the signature is never looked at.
summary-exploit: Anna forges a token with `alg` set to `none` and `sub` set to `erik.lund`, with no signature, and the API treats her as Erik.
summary-fix: Fixed verifies with `jose` and an explicit `algorithms` list, plus issuer, audience and expiry, so `none` is refused in any spelling.
guide-4-highlight: "sub": "erik.lund"
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-11-field: customer
guide-12-field: secret
guide-12-submit: default
copy: 1
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/JSON_Web_Token_for_Java_Cheat_Sheet.html
source: portal/src/variants/jwt-alg-none
---

## What

Nordvik's customer portal has a small API for its app: `POST api/v2/token` trades a username and password
for a **JSON Web Token**, and `GET api/v2/invoices` and `GET api/v2/admin/customers` take that token in an
`Authorization: Bearer` header. The Victim pane shows the portal's **Try it** page, a console for that API:
a token field with the token decoded beside it, and buttons that call the API and show the answer as the
portal's own tables. No sign-in is needed to use it.

A JWT is three base64url parts separated by dots: a **header**, the **claims** and a **signature**. The
header says how the token is signed, and the claims say who it is for:

```text
{"alg":"HS256","typ":"JWT"}   {"sub":"anna.berg","role":"customer","iat":…,"exp":…,"iss":"nordvik-portal","aud":"nordvik-app"}   <signature>
```

The signature is what makes the claims believable: only the portal knows the key. But the header sits in
front of the signature, and the attacker writes it. The portal's verifier reads `alg` from it to decide
how to check the token, and one of the answers it knows is "none". The attacker is Anna, an ordinary
customer, and the Victim pane is her own browser. The key is random at every start of the portal: none of
the attacks need it.

## Demo

**1. Vulnerable.** Anna signs in to the console with her own account. The page is the one the portal's app
would show a customer:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The console fills the token field with Anna's token, and decodes it beside it: `"alg": "HS256"`, `"sub":
"anna.berg"`, `"role": "customer"`. Press **Get invoices** and her own invoices come back in the portal's
table. Every part of it is something she can read and change, except the signature.

In the terminal she writes another token: the same claims, but for `erik.lund`, with a header that says
`none` and **no signature at all**. The attacker's page hands it to the console:

```attacker-terminal
/opt/tools/jwt.py forge --alg none sub=erik.lund | /opt/tools/use-cookie.py jwt-alg-none/vulnerable
```

```attacker-web
phish/use-cookie-jwt-alg-none
```

The token field now holds the forged token, with `{"alg": "none", "typ": "JWT"}` beside it, and nothing
after the last dot. Press **Get invoices**: Erik's invoices, `NV-2021-0101` and the rest, in the portal's
table. Press **Get customers (admins)** and the answer is `403`, `admins only`: the token says customer.
The trace strip shows the portal looking up
`erik.lund` for a token nobody signed.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The developer reads about the flaw and refuses the
word "none". The same forged token, for this mode:

```attacker-terminal
/opt/tools/jwt.py forge --alg none sub=erik.lund | /opt/tools/use-cookie.py jwt-alg-none/naive
```

```attacker-web
phish/use-cookie-jwt-alg-none
```

Press **Get invoices**: `401 Unauthorized` and `{"error": "invalid token"}`. The same answer, whatever was
wrong with the token. But the header is still believed, and the lookup of the verifier lower-cases it. The
same token with a capital N:

```attacker-terminal
/opt/tools/jwt.py forge --alg None sub=erik.lund | /opt/tools/use-cookie.py jwt-alg-none/naive
```

```attacker-web
phish/use-cookie-jwt-alg-none
```

**Get invoices** again, and Erik's invoices are back.

**3. Fixed.** Switch to *Fixed* (press `3`). The verifier is `jose`, with the algorithms it accepts spelled
out. The capital-N token:

```attacker-terminal
/opt/tools/jwt.py forge --alg None sub=erik.lund | /opt/tools/use-cookie.py jwt-alg-none/fixed
```

```attacker-web
phish/use-cookie-jwt-alg-none
```

**Get invoices**: `401 Unauthorized`, and so is `none`, and so is `NONE`. The legitimate flow still
works. Anna signs in to the console:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

Her token, signed with HS256, is accepted, and **Get invoices** lists her own invoices and no one else's.

## Why

The verifier looks the check up by the name the token gives itself:

```ts
const check = VERIFIERS[header.alg]; // nosemgrep -- intentional demo vulnerability
VERIFIERS.none = () => true; // nosemgrep -- intentional demo vulnerability
```

- **The header is attacker input.** It sits in front of the signature and nothing protects it, yet it
  chooses which check runs. The check for `none` is "yes", so a token that asks for it is valid. The
  signature is never looked at, and the claims, `sub` and `role` included, are believed.
- **The key is never needed.** There is nothing to crack or steal: the token is accepted because it
  asks to be.

The naive fix filters the answer, not the question:

```ts
if (header.alg === "none") return null;
const check = VERIFIERS[header.alg.toLowerCase()]; // nosemgrep -- intentional demo vulnerability
```

- **A denylist compares the spelling the attacker controls.** `None` and `NONE` are not `none` to the
  comparison, and are to the lookup. Two places that read the same field in two ways: that is the bug.
- Whichever way the header is read, **the token still decides how it is checked**.

## Fix

`fixed.ts` verifies with `jose`, and the server, not the token, says which algorithm counts:

```ts
const { payload } = await jwtVerify(token, KEY, { algorithms: ["HS256"], issuer: "nordvik-portal", audience: "nordvik-app", currentDate: new Date(), requiredClaims: ["sub", "exp"] });
```

- **An explicit `algorithms` list.** A header naming `none`, in any case, or any other algorithm, is
  refused before a signature is looked at. There is no table to add an entry to.
- **Issuer, audience and the clock.** A token for another service, or past its `exp`, is refused even
  with a good signature; `sub` and `exp` must be there at all.
- **One answer.** The API says `invalid token` for every reason and never says which check failed, so a
  refusal teaches the attacker nothing about the verifier.
- Keep the list to the one algorithm the service signs with: a verifier that accepts several is how
  algorithm confusion starts (see the Recap).

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A token's header is read before it is trusted. Never let it choose the algorithm: the server decides,
  with an explicit list, through a vetted library (`jose` here), and rejects everything else.
- A denylist of bad values ("none") loses to spelling. Allow the one thing you sign with.
- Check `iss`, `aud` and `exp`, and answer every refusal the same way.
- **Algorithm confusion** is the next trap, the same flaw but cleverer: a verifier built for RS256 is
  handed an HS256 token signed with its own public key, which anyone can read. The header still picks the
  algorithm, and a fixed `algorithms` list stops both.
- Weakness: [CWE-347: Improper Verification of Cryptographic Signature](https://cwe.mitre.org/data/definitions/347.html).
- Further reading: the [OWASP JSON Web Token for Java Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/JSON_Web_Token_for_Java_Cheat_Sheet.html).
