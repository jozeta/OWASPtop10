---
id: ssrf-redirect
category: A10
vulnerability: Filter bypass
title: An address check on the first link, and a forum that redirects past it
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 60
cwe: CWE-918
severity: 4
severity_reason: Reaches internal services past the address check, through a redirect
copy: 3
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-3-field: link
guide-3-submit: default
guide-6-field: customer
guide-7-field: secret
guide-7-submit: default
guide-8-field: link
guide-8-submit: default
guide-9-field: link
guide-9-submit: default
guide-13-field: customer
guide-14-field: secret
guide-14-submit: default
guide-15-field: link
guide-15-submit: default
guide-16-field: link
guide-16-submit: default
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html
source: fetcher/src/variants/ssrf-redirect
---

## What

Nordvik's link preview has been through two fixes. The team now does the check properly: the worker
parses the link, **resolves the host name** and refuses it when the address is private, loopback or
link-local. The decimal, hex and octal spellings from the last lesson all resolve to `127.0.0.1` and are
refused, and so is `http://169.254.169.254/`, the cloud **instance metadata service** (the address every
cloud instance asks for its own temporary access keys).

The check has one gap: it looks at the link the customer pasted, and nothing else. The worker fetches with
curl, and curl **follows redirects**. Customers legitimately link to Fjallgear's outdoor forum, and the
forum has a link redirector, `/out?url=`, that sends the visitor to whatever address follows `url=` without
asking where it goes (an **open redirect**, a flaw of the forum, not of Nordvik). So the customer pastes a
link to a public, allowed site, the address check passes, and the site answers "go to 169.254.169.254".

The answer is the same as in the metadata lesson, the instance's access keys, but this time past a check
that did its job.

## Demo

**1. Vulnerable.** In the Victim pane, sign in as Anna Berg, an ordinary customer. Her username:

```victim
anna.berg
```

and her password:

```victim
midsommar-pole-7
```

She lands on Messages. Paste the metadata service's address for the worker's own role into the Link field
and press *Preview link*:

```victim
http://169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker
```

The card's text is the role's access keys, `DEMO-ACCESS-KEY-NOT-REAL` and its secret. The trace strip shows
the worker's `curl GET` of that address. From the attacker box, signed in as Anna in the same way:

```attacker-terminal
curl -s -c ~/vulnerable.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/ssrf-redirect/vulnerable/login -d customer=anna.berg -d secret=midsommar-pole-7
```

```attacker-terminal
curl -s -b ~/vulnerable.jar http://portal:3000/v/ssrf-redirect/vulnerable/messages -d message=Hi --data-urlencode link=http://169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker | grep -o 'DEMO-ACCESS-KEY-NOT-REAL' | head -1
```

**2. Naive fix.** Switch to *Naive fix* (press `2`) and sign in as Anna again: each mode has its own
sign-in. Her username:

```victim
anna.berg
```

and her password:

```victim
midsommar-pole-7
```

The worker now resolves the host name and refuses
private, loopback and link-local addresses. Paste the same link:

```victim
http://169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker
```

"That address is not on the public internet." The check works. Now paste a link to the forum's redirector,
with the same address after `url=`:

```victim
http://www.fjallgear.example/out?url=http://169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker
```

The card shows the keys. The trace says `naive check: www.fjallgear.example → 198.51.100.80 is public →
allowed`, then the worker's `curl GET` of the redirector link. It has **one** line for the whole fetch:
the forum answered `302 Location: http://169.254.169.254/…`, curl followed it, and nothing looked at that
address. From the attacker box:

```attacker-terminal
curl -s -c ~/naive.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/ssrf-redirect/naive/login -d customer=anna.berg -d secret=midsommar-pole-7
```

```attacker-terminal
curl -s -b ~/naive.jar http://portal:3000/v/ssrf-redirect/naive/messages -d message=Hi --data-urlencode link=http://169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker | grep -o 'That address is not on the public internet.'
```

```attacker-terminal
curl -s -b ~/naive.jar http://portal:3000/v/ssrf-redirect/naive/messages -d message=Hi --data-urlencode link='http://www.fjallgear.example/out?url=http://169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker' | grep -o 'DEMO-ACCESS-KEY-NOT-REAL' | head -1
```

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in as Anna again: each mode has its own
sign-in. Her username:

```victim
anna.berg
```

and her password:

```victim
midsommar-pole-7
```

Pasted directly, the metadata address gets the allowlist's
answer, before any request ("We show previews for links to www.fjallgear.example and
www.ledgerly.example."). Now the redirector link that worked on Naive:

```victim
http://www.fjallgear.example/out?url=http://169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker
```

The redirector link is allowed, so the worker fetches it, and the forum answers with the redirect. The page
says "That link redirects to an address we do not preview." The trace shows the decision on the second
request, `fixed: hop 2 Location http://169.254.169.254/… → refused`, and the metadata service never sees a
connection. A redirect between two allowed sites still works, and shows the Ledgerly card:

```victim
http://www.fjallgear.example/out?url=http://www.ledgerly.example/
```

From the attacker box:

```attacker-terminal
curl -s -c ~/fixed.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/ssrf-redirect/fixed/login -d customer=anna.berg -d secret=midsommar-pole-7
```

```attacker-terminal
curl -s -b ~/fixed.jar http://portal:3000/v/ssrf-redirect/fixed/messages -d message=Hi --data-urlencode link=http://169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker | grep -o 'We show previews for links to www.fjallgear.example and www.ledgerly.example.'
```

```attacker-terminal
curl -s -b ~/fixed.jar http://portal:3000/v/ssrf-redirect/fixed/messages -d message=Hi --data-urlencode link='http://www.fjallgear.example/out?url=http://169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker' | grep -o 'That link redirects to an address we do not preview.'
```

```attacker-terminal
curl -s -b ~/fixed.jar http://portal:3000/v/ssrf-redirect/fixed/messages -d message=Hi --data-urlencode link='http://www.fjallgear.example/out?url=http://www.ledgerly.example/' | grep -o 'Ledgerly[^<]*' | head -1
```

## Why

`naive.ts` does the check the cheat sheet asks for, on the host of the link it was given:

```ts
const pin = await resolveChecked(parsed.hostname);
```

and then hands the same link to curl, with redirects on:

```ts
const r = await runCurl([], url, { follow: true }); // nosemgrep -- intentional demo vulnerability
```

- **A check is a statement about one address, at one moment.** `resolveChecked` says that
  `www.fjallgear.example` is `198.51.100.80`, which is public. It says nothing about the next address.
  `follow: true` makes curl send a second request to whatever `Location` the first answer names, and a
  third after that, up to the lab's limit of five. Every one of those addresses is chosen by the remote site.
- **The attacker does not need to run a server, only to find one that redirects.** Open redirects are
  common (login pages with a `next=`, link trackers, "you are leaving" pages), and a site on the
  allowlist, or a site a check trusts for any other reason, is enough. Here it is the forum customers
  already link to.
- **The same gap exists at the DNS level.** A host name that resolved to a public address when the worker
  checked it can resolve to another one when curl looks it up a moment later (a short TTL, or a second
  answer in the list). Checking an address and then connecting by *name* are two lookups. This is why a
  fix resolves once and connects to the address it checked, called **pinning**, and why it applies to every
  redirect as well.
- **A relative `Location` is the same hole in a different spelling.** `Location: //169.254.169.254/` is
  scheme-relative and means another host. A check that reads only the text of the header, or only the
  first link, misses it. The worker has to resolve each `Location` against the current URL, as a browser
  does, before it decides anything.

## Fix

`fixed.ts` gives the decision to `safeFetch`, which follows redirects by hand:

```ts
const result = await safeFetch(start, { hosts: HOSTS, maxBytes: 64 * 1024 });
```

- **Every hop is a new request, and goes through every check again.** The `Location` is resolved against
  the current URL (so relative and scheme-relative forms become full URLs), parsed, and then must have an
  allowed scheme (`http` or `https`, which refuses `file://` and `gopher://` as a redirect target), no
  userinfo, the exact allowed host name and the default port. Only then is the name resolved, every
  answer checked, and the one address pinned, so a request is made to an address that was checked.
- **At most three redirects.** The fourth is refused, so a redirect loop or a long chain ends quickly, and
  one time budget (3 seconds) covers all hops.
- **Redirects to another origin start fresh.** Whatever the caller attached to the request (a header, a
  body) does not follow a redirect to another origin, even an allowed one.
- **The refusal says what happened.** `safeFetch` reports which request it refused. The first link is
  refused with the allowlist text. A later hop gets its own, because the customer's link was fine:

```ts
if (result.kind === "refused") return { kind: "refused", message: result.hop > 1 ? REDIRECT_REFUSED : REFUSED, trace: result.trace };
```

  The page never echoes the address, and the trace line carries the `Location`, with control characters
  removed.
- **What the lab cannot show.** The strongest layer is outside the application: **egress filtering**. A
  fetch worker that may only reach the internet through an outbound proxy, or whose firewall denies the
  metadata address and every private range, would fail the redirect even if the application check were
  wrong. Cloud providers add another: the second version of the metadata service (IMDSv2) needs a session
  token fetched with a PUT request first, which a plain GET through a followed redirect does not have.

The curl options in `curl.ts` (5 seconds, a limit of five redirects, a size limit, no config files)
are the lab's own safety bounds, not part of the lesson. The diff below is the real change between the
vulnerable and the fixed code:

## Recap

- Check the address of **every** request the worker makes, not only the first: a redirect is a new URL
  chosen by someone else. Turn client-side redirect following off, or follow by hand and check each hop.
- Resolve once, check every answer, and connect to the address you checked (pin it). Two lookups, one
  for the check and one for the connection, can disagree: that is DNS rebinding, a second answer or a
  redirect changing the address after the check.
- Resolve a relative or scheme-relative `Location` against the current URL before you look at it, and
  accept only `http` and `https`.
- Prefer an allowlist of the hosts a feature needs over a check of what an address is: even an allowed
  site can have an open redirect.
- Add egress filtering as a second layer: deny-by-default outbound rules for the worker (a firewall or an
  outbound proxy), and on a cloud instance the metadata service's token-based version. The lab cannot show
  this layer.
- Weakness: [CWE-918: Server-Side Request Forgery (SSRF)](https://cwe.mitre.org/data/definitions/918.html).
- Further reading: the [OWASP Server-Side Request Forgery Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).
