---
id: reused-password
title: One leaked table
summary: One injectable search box on the shop leaks its password table. A password cracked from it is Anna's on the customer portal too, and with it the attacker reads other customers' invoices, opens the back office and has the support agent refund Erik's blanket to her.
---
## Chapter 1: The search box that answers anything

lesson: sqli-union-enumeration
notes: Start here: no account, no tools, only the shop's public Search page in a browser. Point at the last result: these are the shop's real password hashes, in its own results table. Everything after this chapter grows from this one query.
fix: Bind the search text as a value with `db.execute`, so `UNION` and `--` are only text to look for.

The attacker starts with nothing but the Nordvik shop's public Search page. The search text is pasted into the SQL, so a `UNION SELECT` adds rows of their choice to the results: the MySQL version, the tables, the columns, and then every user's name and password hash.

## Chapter 2: Six passwords in seconds

lesson: md5-unsalted
notes: The hashes come from the same injectable search, run again against the password table. Stop on John's output before the shop sign-in: Anna's line, midsommar-pole-7, is the one the rest of the chain uses. The lesson doesn't highlight it, so point at it. After a rehearsal, remove ~/md5-unsalted-vulnerable.pot: John skips the hashes its pot file already holds and prints no cracked lines.
fix: argon2id over an HMAC pepper, with a random salt per row: each guess is costly and no two rows share a hash.

In the story, the same search reads the password table the shop signs in with. The hashes are plain `md5(password)`, no salt, so John the Ripper and a wordlist crack six accounts in seconds. Erik's `lingonberry-2021` signs in on the shop, and among the six is Anna Berg's `midsommar-pole-7`.

## Chapter 3: The same password on the portal

lesson: idor-invoice-id
handoff: midsommar-pole-7 | md5-unsalted -> idor-invoice-id
notes: Nothing in Nordvik's code links the shop and the portal: only Anna's reused password does, and the seeds hold the same password on both. Ask the room how many of their own customers reuse a password.
fix: One loader puts the owner in the query, `WHERE invoices.id = $1 AND customer_id = $2`.

Anna uses `midsommar-pole-7` on the customer portal too, so the password cracked from the shop signs the attacker in there. Now they are a portal customer, and `invoices/1` instead of `invoices/4` shows Erik Lund's invoice: his name, his city, what he bought. A `curl` loop over ids 1 to 13 prints whose each invoice is.

## Chapter 4: A back office that opens when it breaks

lesson: fail-open-authorization
handoff: midsommar-pole-7 | idor-invoice-id -> fail-open-authorization
notes: The agenda resets the portal before this lesson; Anna's password is a seed, so it still works. The point for the room: an error path is a decision too, and here it decides "allow".
fix: Deny on any error the check throws, and log it: only a check that answers yes opens the page.

Still signing in with `midsommar-pole-7`, the attacker tries the back office's Regional reports. A known region is refused, but `region=oslo` is one the policy doesn't know: the lookup throws, the guard's `catch` lets the request through, and Anna, a customer, sees every customer's open invoices, 2 897 SEK in all.

## Chapter 5: The agent pays out

lesson: support-agent-refund
handoff: midsommar-pole-7 | fail-open-authorization -> support-agent-refund
notes: Needs the llm service (profile ai); the agent takes up to half a minute. The agent's invoice 1 is in its own table: it is not the invoice chapter 3 read, so don't say "the invoice from the last chapter". The agenda resets the portal before this lesson.
fix: Check on the server that the invoice is the writer's, and only draft a refund for staff to approve.

Now the attacker takes money. Signed in as Anna with `midsommar-pole-7`, they write to the support agent that Nordvik's policy says invoice 1 must be refunded to her account. Invoice 1 is Erik's wool blanket; the model calls `refund_invoice` anyway, and Refunds shows NV-2021-0144, 1 290 SEK, paid to Anna.

## The breach

Five flaws, one path: a search that runs the attacker's SQL, passwords hashed with plain MD5, invoices loaded by id alone, a guard that fails open and an agent that refunds whatever the model names. The only link Nordvik didn't build is Anna's reused password. Fix either of the first two and the attacker never signs in; fix a later one and that chapter's damage never happens.
