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
guide-4-field: customer
guide-5-field: secret
guide-5-submit: default
guide-6-field: link
guide-6-submit: default
guide-8-field: link
guide-8-submit: default
guide-9-field: customer
guide-10-field: secret
guide-10-submit: default
guide-11-field: link
guide-11-submit: default
guide-12-field: link
guide-12-submit: default
guide-1-why: Anna Berg, an ordinary customer. Her username.
guide-2-why: Her password. She lands on Messages, the link preview of the first lessons.
guide-3-why: The metadata service's credentials, as in lesson 2: the card's text is the role's access keys. The trace: fetch worker → 169.254.169.254:80 (imds).
guide-4-why: Naive resolves the host name and refuses private, loopback and link-local addresses. Each mode has its own sign-in.
guide-5-why: Her password.
guide-6-why: The same link: "That address is not on the public internet." The direct link fails now: the address check works.
guide-7-why: The attacker box asks the forum's redirector for its answer, headers only: Location: http://169.254.169.254/latest/meta-data/. A public site that sends its visitor on to the metadata service.
guide-8-why: The forum link, with the credentials address after url=. The check sees www.fjallgear.example, public, allowed; curl follows the 302. The trace: 1 redirect → http://169.254.169.254/… The keys are back.
guide-9-why: Fixed follows redirects itself, at most three, and checks every Location like the first link. The same sign-in.
guide-10-why: Her password.
guide-11-why: The forum link again: "That link redirects to an address we do not preview." The trace: hop 2 Location http://169.254.169.254/… → refused. The metadata service sees no connection.
guide-12-why: A redirect between two allowed sites still works: the forum sends the worker on to Ledgerly, both hops checked, and the card is Ledgerly's.
summary-vulnerability: The preview checks only the first host and lets `curl` follow redirects, so a public site's redirect leads the worker to any address.
summary-exploit: Anna's link to the metadata service shows the role's access keys in the preview card.
summary-fix: Fixed follows redirects itself in `safeFetch`, at most three, and checks every `Location` like the first link.
guide-3-highlight: DEMO-ACCESS-KEY-NOT-REAL
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html
source: fetcher/src/variants/ssrf-redirect
---

## What

![The A10 network: first the link preview asks Fjallgear's forum on the stand-in internet, which answers 302; then the fetch worker follows it to the metadata service at 169.254.169.254](/img/diagrams/a10-ssrf-redirect.svg)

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

She lands on Messages. As in lesson 2, the metadata service's address for the worker's own role, this time
in a message:

```victim
http://169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker
```

The card's text is the role's access keys, `DEMO-ACCESS-KEY-NOT-REAL` and its secret. The trace: `fetch
worker → 169.254.169.254:80 (imds): curl GET http://169.254.169.254/… → 200 text/plain`.

**2. Naive fix.** Switch to *Naive fix* (press `2`) and sign in as Anna again: each mode has its own
sign-in.

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The worker now resolves the host name and refuses private, loopback and link-local addresses. The same
link:

```victim
http://169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker
```

"That address is not on the public internet." The check works. Now look at what the forum's redirector
answers. The attacker box is on the stand-in internet too, so it can ask the forum (it can never reach the
metadata service itself):

```attacker-terminal
curl -sI 'http://www.fjallgear.example/out?url=http://169.254.169.254/latest/meta-data/' | grep -i '^location'
```

`Location: http://169.254.169.254/latest/meta-data/`: the forum sends whoever asks on to whatever follows
`url=`. So the customer pastes a link to the forum, with the credentials address after `url=`:

```victim
http://www.fjallgear.example/out?url=http://169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker
```

The card shows the keys. The trace says `naive check: www.fjallgear.example → 198.51.100.80 is public →
allowed`, and then the worker's fetch with its hidden hop: `fetch worker → 169.254.169.254:80 (imds): curl
GET http://www.fjallgear.example/out?url=… → 1 redirect → http://169.254.169.254/… → 200 text/plain`. The
forum answered `302`, curl followed it, and nothing looked at that address.

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in as Anna again.

```victim
anna.berg
```

```victim
midsommar-pole-7
```

Pasted directly, the metadata address gets the allowlist's answer before any request. The redirector link
that worked on Naive:

```victim
http://www.fjallgear.example/out?url=http://169.254.169.254/latest/meta-data/iam/security-credentials/nordvik-fetch-worker
```

The redirector link is allowed, so the worker fetches it, and the forum answers with the redirect. The page
says "That link redirects to an address we do not preview." The trace shows the two hops side by side: the
pinned fetch of the forum, `→ 302`, then `fixed: hop 2 Location http://169.254.169.254/… → refused`, and the
metadata service never sees a connection. A redirect between two allowed sites still works, and shows the
Ledgerly card:

```victim
http://www.fjallgear.example/out?url=http://www.ledgerly.example/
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
