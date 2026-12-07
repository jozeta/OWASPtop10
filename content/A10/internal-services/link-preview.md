---
id: ssrf-link-preview
category: A10
vulnerability: Internal services
title: A link preview that reads the Nordvik Ops console
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 10
cwe: CWE-918
severity: 4
severity_reason: Reads Nordvik's internal Ops console through the portal
copy: 3
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-3-field: link
guide-3-submit: default
guide-4-field: link
guide-4-submit: default
guide-5-field: customer
guide-6-field: secret
guide-6-submit: default
guide-7-field: link
guide-7-submit: default
guide-8-field: link
guide-8-submit: default
guide-9-field: customer
guide-10-field: secret
guide-10-submit: default
guide-11-field: link
guide-11-submit: default
guide-12-field: link
guide-12-submit: default
guide-1-why: Anna Berg is an ordinary customer of the portal. Her username.
guide-2-why: Her password. She lands on Messages: a message to customer service, with a Link field whose link the portal previews as a card.
guide-3-why: The Ops console's own address, which no customer can open. The card reads "Nordvik Ops", and its second line is the deploy token. The trace: fetch worker → 10.69.0.20:80 (backend).
guide-4-why: The console's customer list, through the same card: erik.lund, his name and his email. Staff-only data, read by a customer through a message.
guide-5-why: Naive refuses host names that end in .internal. Each mode has its own sign-in.
guide-6-why: Her password, as before.
guide-7-why: The console again: "We do not preview internal addresses." The plain link fails now.
guide-8-why: The same host with a trailing dot. The string does not end in .internal, the resolver finds the same host: "Nordvik Ops", token and all.
guide-9-why: Fixed previews only the two sites customers share, by exact host name. The same sign-in.
guide-10-why: Her password.
guide-11-why: The console: "We show previews for links to www.fjallgear.example and www.ledgerly.example." Refused before any request, so Ops sees nothing.
guide-12-why: A forum thread customers do share. The card is "Which winter boots for Abisko? · Fjallgear", fetched from the one address the worker checked and pinned.
summary-vulnerability: The link preview hands the customer's link to `curl` unchecked, so the fetch worker opens any address it can reach, internal ones included.
summary-exploit: Anna's links to `admin.nordvik.internal` show the Ops console in the preview card: its deploy token, then Erik's name and email from the customer list.
summary-fix: Fixed previews only `www.fjallgear.example` and `www.ledgerly.example`, by exact host name, through `safeFetch`, which pins the address it checked.
guide-3-highlight: DEMO-DEPLOY-TOKEN-NOT-REAL
guide-4-highlight: erik.lund@nordvik.example
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html
source: fetcher/src/variants/ssrf-link-preview
---

## What

![The A10 network: the customer's link goes to the portal, the portal hands it to the fetch worker, and the worker fetches Nordvik Ops at 10.69.0.20 on the backend network](/img/diagrams/a10-ssrf-link-preview.svg)

Customers write to customer service from the portal's Messages page. Paste a link into a message and
the portal shows a **preview card**: the page's title, its description and the start of its text. The
portal does not fetch the page itself. It hands the link to Nordvik's fetch worker, an internal
service that fetches links for the portal (previews, logo imports, webhook tests), and shows what
comes back.

That is the whole feature, and the whole problem. The worker sits **inside** Nordvik's network, and
the customer decides where it goes. Behind that network is Nordvik Ops, the staff console at
`admin.nordvik.internal`: no sign-in, because "only the network can reach it". A customer cannot
reach it. The worker can, and it fetches any link it is given. This is **server-side request forgery**
(SSRF): the attacker does not attack the internal service, they make a trusted server do it, and read
the answer in a preview card.

## Demo

**1. Vulnerable.** In the Victim pane, sign in as Anna Berg, an ordinary customer. Her username:

```victim
anna.berg
```

and her password:

```victim
midsommar-pole-7
```

She lands on Messages. An ordinary link in the Link field gives an ordinary card. Now paste an address
no customer can open from outside, the console's:

```victim
http://admin.nordvik.internal/
```

The card is titled "Nordvik Ops", and its second line is the console's own description: "Deploy token
DEMO-DEPLOY-TOKEN-NOT-REAL · 5 customers · 3 open cases". The trace strip names who fetched it and where:
`fetch worker → 10.69.0.20:80 (backend): curl GET http://admin.nordvik.internal/ → 200 text/html`. The
console has a second page, the customer list:

```victim
http://admin.nordvik.internal/customers
```

The card's text now holds `erik.lund`, his name and his email. Staff-only data, read by a customer
through a message. Nothing here is an exploit in the usual sense: no payload, no broken parser.

**2. Naive fix.** Switch to *Naive fix* (press `2`) and sign in as Anna again: each mode has its own
sign-in.

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The developer blocks internal host names. The console's address again:

```victim
http://admin.nordvik.internal/
```

"We do not preview internal addresses." The check works on what it was given. A fully qualified
domain name may end in a dot, and `admin.nordvik.internal.` is the same host to the resolver, but not
to the string check:

```victim
http://admin.nordvik.internal./
```

The card is "Nordvik Ops" again, deploy token and all. The trace says why: `naive filter:
admin.nordvik.internal. does not end in .internal → allowed`.

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in as Anna again.

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The console's address:

```victim
http://admin.nordvik.internal/
```

"We show previews for links to www.fjallgear.example and www.ledgerly.example." The dotted form gets the
same answer, and so does any other host, address or redirect. The trace says `fixed:
admin.nordvik.internal is not an allowed host → refused`, and Ops never sees a request. A link to a site
customers do share still works:

```victim
http://www.fjallgear.example/forum/winter-boots
```

The card is titled "Which winter boots for Abisko? · Fjallgear", and the trace shows the worker's pinned
fetch: `fetch worker → 198.51.100.80:80 (internet): pinned GET http://www.fjallgear.example/forum/winter-boots → 200`.

## Why

`vulnerable.ts` hands the customer's link to curl, and follows redirects:

```ts
const r = await runCurl([], url, { follow: true });
```

- **The link is the destination.** Nothing asks where `url` points. Names the worker can resolve
  and addresses it can route to are all fair game: here `admin.nordvik.internal` on the `backend`
  network, which the portal and the worker share and no customer reaches.
- **The service trusts the network.** Nordvik Ops has no sign-in, so a request from inside is a
  request from staff. The worker is inside, and it acts for whoever sends it a link.
- **The answer comes back.** A preview shows the page, so this SSRF is not blind: the attacker reads
  the console in the card.

The naive fix blocks names:

```ts
if (host === "localhost" || host.endsWith(".internal")) {
```

- It tests the text of the host name, not the host. `admin.nordvik.internal.` ends in a dot, so it
  does not end in `.internal`, and the resolver, which treats the dot as the root, finds the same
  service.
- A deny list is a list of the forms its author thought of. Addresses (`10.69.0.20`), other names
  and redirects reach the same place. Later lessons in this category take those routes.

## Fix

`fixed.ts` turns the question round: not "is this link bad?" but "is it one of the two sites
customers share?".

```ts
const HOSTS = ["www.fjallgear.example", "www.ledgerly.example"];
```

```ts
const result = await safeFetch(start, { hosts: HOSTS, maxBytes: 64 * 1024 });
```

`safeFetch` (`safe-fetch.ts`) applies the same checks to the link and to every redirect it follows,
and no mode can skip one:

- **Parse first, then decide.** The link is parsed as a URL, and the checks run on the parsed parts:
  the scheme must be `http` or `https` (`FILE:` and `gopher:` are refused), there must be no
  userinfo (`http://www.fjallgear.example@admin.nordvik.internal/` is a request to the part after
  the `@`), and the host name must be on the list exactly, with the default port. A trailing dot, a
  decimal or hex address and an IPv6 form are all different names, so none is on the list.
- **Resolve once, check every answer, connect to that address.** The worker looks the name up, refuses
  it when any answer is a private, loopback, link-local or other reserved address, and connects to
  the one address it checked, not to the name again. A name that answers a public address once and
  a private one the second time (DNS rebinding) gets no second lookup.
- **Redirects are followed by hand, at most three times,** and each `Location` (relative ones
  resolved against the current URL) goes through every check again. An allowed site that redirects to
  `http://admin.nordvik.internal/` is refused at that hop.
- **Refuse before connecting, with one message.** A refused link causes no request at all, and the
  answer is the same for every refused link, so it tells nothing about what exists inside. Fixed never
  puts a fetched body into an error. The fetch has a 3 second budget and a 64 KiB cap.

The curl options in `curl.ts` (5 seconds, a size limit, no config files) are the lab's own
safety bounds, not part of the lesson, so they are not in the diff.

Two things this fix does not do. An allowlist of host names is only as safe as those sites:
Fjallgear is a third party, and a redirect on its side is the subject of a later lesson (the hop
checks above are what stop it). And the lab's address list leaves the documentation range
`198.51.100.0/24` open, because the stand-in internet lives there; a production list follows the
IANA special-purpose address registry. The deeper fix is on the other side: Nordvik Ops should ask
for a sign-in, and the worker should be on a network that cannot reach it, so that a flaw in one
feature is not a key to every internal service.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A server that fetches a URL for a user fetches it from where the server is: inside the network,
  past the firewall, trusted by every internal service.
- Blocking host names or address ranges by text fails on the first alternative form (a trailing
  dot, a decimal address, a redirect). Allow what the feature needs, by exact host name, after
  parsing.
- Resolve the name yourself, check every answer, connect to the address you checked, and check every
  redirect hop the same way.
- Check with the parser that fetches: for `http://x\@admin.nordvik.internal/` Naive's URL parser sees the
  host `x` and curl sees `admin.nordvik.internal`, so it passes the filter and reaches Ops too.
- Internal services must not trust the network alone: require authentication, and keep fetch
  workers off networks they have no business on.
- Add egress control as a second layer: deny-by-default outbound filtering for the worker (a
  firewall or proxy that lets it reach only the sites it needs), so a flaw in the application check
  still cannot reach Ops. The lab cannot show this layer: its worker has no outbound filter besides
  the networks it is attached to.
- Weakness: [CWE-918: Server-Side Request Forgery (SSRF)](https://cwe.mitre.org/data/definitions/918.html).
- Further reading: the [OWASP Server-Side Request Forgery Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).
