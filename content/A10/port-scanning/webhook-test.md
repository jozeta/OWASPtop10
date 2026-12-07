---
id: ssrf-port-scan
category: A10
vulnerability: Port scanning
title: A webhook test that maps the internal network
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 30
cwe: CWE-918
severity: 2
severity_reason: Maps the internal network's services: reconnaissance only, and noisy
copy: 3
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-3-field: endpoint
guide-3-submit: default
guide-4-field: endpoint
guide-4-submit: default
guide-5-field: endpoint
guide-5-submit: default
guide-6-field: endpoint
guide-6-submit: default
guide-10-field: customer
guide-11-field: secret
guide-11-submit: default
guide-12-field: endpoint
guide-12-submit: default
guide-13-field: endpoint
guide-13-submit: default
guide-16-field: customer
guide-17-field: secret
guide-17-submit: default
guide-18-field: endpoint
guide-18-submit: default
guide-1-why: Anna Berg, an ordinary customer. Her username.
guide-2-why: Her password. She lands on Send a test event: the worker POSTs a small event to the endpoint she types, and the page says how that went.
guide-3-why: Ops by its internal name: "Delivered: HTTP 404 from 10.69.0.20 port 80". No page, but the status and the address that answered: a web server lives at 10.69.0.20.
guide-4-why: The same host, port 81: "(7) Failed to connect … Couldn't connect to server". The host is there, nothing listens on that port.
guide-5-why: An address nobody uses: "(28) … Timeout was reached" after a second. No host answered at all.
guide-6-why: Redis's port: "(52) Empty reply from server". Something listens and hung up on the web request. Open, closed and absent read differently.
guide-7-why: So a program can map the network. The attacker box signs in as Anna and keeps her session in ~/vulnerable.jar.
guide-8-why: sweep.py runs ffuf over hosts 1 to 30 on port 80, four at a time, and keeps every answer that is not a timeout: 10.69.0.10, .12, .20 and .21.
guide-9-why: Twelve common ports on those four hosts: 10.69.0.10:4000 is the fetch worker, 10.69.0.20:80 Ops and 10.69.0.21:6379 Redis. The next attack knows where to aim.
guide-10-why: Naive hides curl's error text and the address. Each mode has its own sign-in.
guide-11-why: Her password.
guide-12-why: The closed port: "We could not deliver the test event." A closed port and a silent host read the same now: the error text no longer separates them.
guide-13-why: Ops: "Test event delivered (HTTP 404)." The page still says delivered or not, one bit per address and port.
guide-14-why: The attacker box signs in for this mode.
guide-15-why: The port sweep reuses the four hosts and keeps only "delivered": 10.69.0.10:4000 and 10.69.0.20:80. Every service that speaks HTTP is mapped; only Redis hides.
guide-16-why: Fixed sends test events only to the registered integration, hooks.ledgerly.example. The same sign-in.
guide-17-why: Her password.
guide-18-why: Ops: "Webhooks can only go to a registered integration (hooks.ledgerly.example)." Every other endpoint gets the same text, before any connection: nothing to tell apart.
summary-vulnerability: The webhook test POSTs to any address the customer types and reports curl's own error and the address that answered.
summary-exploit: Open, closed and absent read differently, so `sweep.py` maps the backend from Anna's session: the fetch worker, Ops and Redis on `10.69.0.21:6379`.
summary-fix: Fixed sends test events only to the registered integration, `hooks.ledgerly.example`; every other endpoint gets the same refusal before any connection.
guide-8-highlight: 4 live
guide-9-highlight: 10.69.0.21:6379  live
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html
source: fetcher/src/variants/ssrf-port-scan
---

## What

![The A10 network: the webhook test goes from the portal through the fetch worker to every host and port on the backend network, and finds the worker on 4000, Nordvik Ops on 80 and Redis on 6379](/img/diagrams/a10-ssrf-port-scan.svg)

Customers can have the portal send them events: a paid invoice, a new message. Under Integrations,
Send a test event, they type the address of their webhook endpoint and the portal has Nordvik's fetch
worker POST a small test event to it. So that a customer can fix a broken setup, the page **reports
exactly what happened**: "Delivered: HTTP 200 from 198.51.100.80 port 80", or why not, in curl's own
words: "Failed to connect ... Couldn't connect to server", "Timeout was reached", "Empty reply from
server".

The worker sits inside Nordvik's backend network, where the internal tools live. It will POST to any
address it is given, and it says how that went. That makes the page a **port scanner** that starts
inside the network: each address and port a customer tries comes back as open, closed or silent.
Nothing is read from the internal services (the answer shows no page), but the attacker learns what
is there, and that is where the next attack aims.

The sweeps below are bounded: 30 host numbers and 12 ports. `/opt/tools/sweep.py` runs `ffuf` four
requests at a time, because the worker handles four at once and turns more away as busy, which would
spoil the result. Those bounds belong to the lab, not to the lesson.

## Demo

**1. Vulnerable.** In the Victim pane, sign in as Anna Berg, an ordinary customer. Her username:

```victim
anna.berg
```

and her password:

```victim
midsommar-pole-7
```

She lands on Send a test event. The first address is Nordvik Ops, the internal console from the
first lesson, by its internal name:

```victim
http://admin.nordvik.internal/
```

"Delivered: HTTP 404 from 10.69.0.20 port 80". The page does not show Ops's page, but it answers with
the status and the address and port that answered: a web server lives at 10.69.0.20. The trace shows
the same hop: `fetch worker → 10.69.0.20:80 (backend): curl POST http://admin.nordvik.internal/ → 404`.
The same address with another port reads differently:

```victim
http://10.69.0.20:81/
```

"Could not deliver: (7) Failed to connect to 10.69.0.20 port 81 ...: Couldn't connect to server": the
host is there and nothing listens on port 81. An address nobody uses reads differently again:

```victim
http://10.69.0.30/
```

"(28) Failed to connect to 10.69.0.30 port 80 after 1000 ms: Timeout was reached": no host answers. And
a service that is not HTTP at all:

```victim
http://10.69.0.21:6379/
```

"(52) Empty reply from server": something listens on port 6379 and hung up on the web request. That is
Redis, the cache. Three different answers, and they tell open, closed and absent apart.

So a program can map the network. From the attacker box, signed in as Anna:

```attacker-terminal
/opt/tools/portal-login.py ssrf-port-scan/vulnerable anna.berg midsommar-pole-7
```

First every host number from 10.69.0.1 to 10.69.0.30 on port 80. A host that is absent times out, so the
sweep keeps every answer that did not:

```attacker-terminal
/opt/tools/sweep.py hosts vulnerable
```

`10.69.0.10`, `.12`, `.20` and `.21`: `4 live`. Now twelve common ports on each of those four (48
requests), keeping the answers that mean something listens (delivered, or an empty reply from a service
that is not HTTP):

```attacker-terminal
/opt/tools/sweep.py ports vulnerable
```

`10.69.0.10:4000  live` is Nordvik's own fetch worker, `10.69.0.20:80` is Ops, and `10.69.0.21:6379` is
Redis: `3 live`. Host `12` is up and listens on none of the twelve ports: the portal serves only on its
customer-facing address. The attacker now knows which internal services exist and where to send the
next request.

**2. Naive fix.** Switch to *Naive fix* (press `2`) and sign in as Anna again: each mode has its own
sign-in.

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The developer stops showing curl's error text and the address. The closed port again:

```victim
http://10.69.0.20:81/
```

"We could not deliver the test event." There is one failure text now, so a closed port and a silent host
read the same, and the trick of part 1 is gone. But Ops:

```victim
http://admin.nordvik.internal/
```

"Test event delivered (HTTP 404)." The page still says whether the event was **delivered**, and that is
a yes or no per address and port. The attacker box signs in for this mode:

```attacker-terminal
/opt/tools/portal-login.py ssrf-port-scan/naive anna.berg midsommar-pole-7
```

and sweeps the ports of the four hosts part 1 found, keeping only what was delivered:

```attacker-terminal
/opt/tools/sweep.py ports naive
```

`10.69.0.10:4000` and `10.69.0.20:80`, `2 live`: every service that speaks HTTP is mapped. Redis, which
does not speak HTTP, is hidden by this fix, but the attacker knows the rest of the network now, and
Redis is one `gopher://` lesson away.

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in as Anna again.

```victim
anna.berg
```

```victim
midsommar-pole-7
```

Ops, by its internal name:

```victim
http://admin.nordvik.internal/
```

"Webhooks can only go to a registered integration (hooks.ledgerly.example)." Every address gets the same
text, whatever it is, and the worker makes no connection, so both sweeps print `0 live`. The registered
endpoint, `http://hooks.ledgerly.example/nordvik`, still gets its event: "Test event delivered (HTTP 200)."

## Why

`vulnerable.ts` POSTs the test event to whatever address the customer typed:

```ts
const r = await runCurl(["-X", "POST", "-H", "Content-Type: application/json", "--data", TEST_EVENT], url); // nosemgrep -- intentional demo vulnerability
```

and reports what happened, in curl's own words and with the address that answered:

```ts
if (!r.ok) return { kind: "webhook", failed: { error: r.error ?? "curl failed" }, trace }; // nosemgrep -- intentional demo vulnerability
```

- **The page is a measuring instrument.** Each request has three outcomes the page tells apart:
  an answer (open), a refusal (a live host, nothing on that port) and a timeout (no host). That is
  what a port scanner does, run from inside the network: the worker reaches addresses no customer
  can, so the scan sees what the firewall hides from outside.
- **A "helpful" error is the leak.** Showing curl's message turns connection failures into
  information. The reason is what separates closed from absent; the status and address separate
  the services.
- **Not seeing the page is not safety.** The attacker reads no internal page here. Knowing that
  `10.69.0.21:6379` answers with an empty reply is already enough to aim a Redis attack at it.

The naive fix removes the error text and the address:

```ts
if (answer.failed) return { kind: "webhook", failed: { error: "We could not deliver the test event." }, trace: [...answer.trace, note] }; // nosemgrep -- intentional demo vulnerability
```

- It still reports **delivered or not**. One bit per address and port is all a port scan needs for
  the services that speak HTTP, and every other network service is one wrong guess away from one.
- The time the page took (and the "ms" Vulnerable shows) is a second channel: a refused connection
  returns at once, a silent host after a second. The naive fix does not show it, but a client can
  time its own request, and a sweep that filters on the response time (ffuf has `-ft` for that) can
  tell the live hosts from the silent ones again. Hiding the text is not enough.

## Fix

`fixed.ts` allows one endpoint, the integration the customer registered:

```ts
const HOSTS = ["hooks.ledgerly.example"];
```

```ts
request: { method: "POST", headers: { "content-type": "application/json" }, body: TEST_EVENT },
```

`safeFetch` (`safe-fetch.ts`) parses the endpoint, allows only `http` and `https`, no userinfo, the
exact host name and the default port, resolves the name and refuses it when any answer is a private,
loopback or link-local address, connects to the one address it checked, and does the same for every
redirect hop (at most three). A POST that is redirected with a 301, 302 or 303 continues as a plain
GET without the event, and a 307 or 308 repeats the POST, each hop through the same checks. Every
address that is not the registered host gets one text before any connection is made, so a scan
learns nothing: 10.69.0.20 and 10.69.0.30 read exactly the same, and Ops sees no request.

What a delivery says is cut down too: "Test event delivered (HTTP 200)". There is no address of the
other side, no body, no timing. The cap is 16 KiB for the whole delivery, and the worker waits at
most three seconds.

The curl options in `curl.ts` (5 seconds, 1 second to connect, a size limit, four at once, no
config files) are the lab's own safety bounds, not part of the lesson, so they are not in the diff.

Two limits. A test event that is delivered is still a request from the worker: the registered host is
only as trustworthy as its DNS and its redirects, which is what the pinned address and the hop
checks are for. And the lab's address list leaves the documentation range `198.51.100.0/24` open,
because the stand-in internet lives there; a production list follows the IANA special-purpose
address registry.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A feature that makes the server connect to an address a customer chose, and says how it went, is a
  port scanner inside your network. Treat the outcome as data: open, closed, absent, the time it
  took, and the error text.
- Hiding the error text is not a fix. "Delivered or not" is one bit per address and port. The fix is
  to decide where the feature may connect: allow the registered endpoint by exact host name, and
  give every other address the same refusal before any connection.
- Do not show the address, the timing or the body of the other side in an answer either. Say that
  the event was delivered, and its status.
- Add **deny-by-default egress filtering** for the worker as a second layer: a firewall, security
  group or proxy that lets it connect only to the integrations it needs, so a flaw in the
  application check still cannot reach the backend network. Put the internal services on a network
  the fetching worker cannot reach, and make them require a sign-in even from inside. The lab's
  worker sits on the backend network by design, so it cannot show this layer.
- Weakness: [CWE-918: Server-Side Request Forgery (SSRF)](https://cwe.mitre.org/data/definitions/918.html).
- Further reading: the [OWASP Server-Side Request Forgery Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).
