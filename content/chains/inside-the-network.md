---
id: inside-the-network
title: From one webhook form to the cache
summary: A customer's webhook test reaches Nordvik's internal network. It maps the backend, a link preview reads the Ops console it found, and the same webhook form speaks Redis: every customer is told to pay a new bank account.
---
## Chapter 1: A webhook test that answers too much

lesson: ssrf-port-scan
notes: Anna's account is only the way in: any customer could do this. Name the two things the next chapters use: the web server at admin.nordvik.internal and Redis on port 6379.
fix: Send test events only to the registered integration, `hooks.ledgerly.example`; refuse every other endpoint.

Signed in as an ordinary customer, the attacker opens the portal's webhook test. It posts to any address and reports what answered: `admin.nordvik.internal` gives "HTTP 404 from 10.69.0.20 port 80", and `sweep.py` maps the backend from Anna's session: four live hosts, and Redis on `10.69.0.21:6379`.

## Chapter 2: The console in a link preview

lesson: ssrf-link-preview
handoff: admin.nordvik.internal | ssrf-port-scan -> ssrf-link-preview
notes: The deploy token shows up again in chapter 3, read from Redis: the same token found a second way, not used. Say what it would be worth on a real network.
fix: Preview only `www.fjallgear.example` and `www.ledgerly.example`, by exact host, through `safeFetch`.

The scan found a web server at `admin.nordvik.internal`. The attacker pastes that address into a message; the preview hands the link to `curl` unchecked, so the card shows Nordvik Ops: its deploy token, then its customer list with Erik's email.

## Chapter 3: The cache takes orders

lesson: ssrf-gopher-redis
handoff: 6379 | ssrf-port-scan -> ssrf-gopher-redis
notes: The agenda resets the portal before this lesson. Redis's dangerous commands are off in the lab: name the web shell and cron routes, don't show them. The impact is the notice on the sign-in page.
fix: Allow only `hooks.ledgerly.example` over http or https through `safeFetch`, which refuses private addresses.

The scan also found Redis on port 6379. The webhook test lets `curl` use any protocol, so a `gopher://cache.nordvik.internal:6379/` endpoint sends raw lines to it: `GET` reads Ops's deploy token, `SET` writes a service notice, and the portal's sign-in tells every customer to pay a new bank account.

## The breach

Three chapters, two forms: a webhook test and a link preview that fetch whatever a customer types. Fix the webhook test and there is no map and no Redis; the preview would still read the console, so each fetch needs its own allowlist. Nordvik's internal services trusted their network, and the fetch worker put every customer inside it.
