---
id: attack-leaves-no-trace
category: A09
vulnerability: Missing security logging
title: An attack that leaves no trace
target: shop
entry: search
modes: vulnerable, naive, fixed
order: 10
cwe: CWE-223
severity: 4
severity_reason: Every password hash is stolen and nothing records it
guide-1-why: A03's UNION injection, replayed from the attacker's box with `curl`. `grep` keeps only the 32-character MD5 hashes the shop's own results table printed, and `head -3` the first three: admin's comes first.
guide-2-why: Nordvik Ops · Logs is where the shop's operators look when something is wrong. Every password hash just left the database, and the shop wrote nothing about it.
guide-3-why: The naive fix logs database errors and raises an alert when the search text matches `union\s+select`. The same UNION: the hashes still print, because A09 only watches; blocking the injection is A03's lesson.
guide-4-why: This time there is a trace: the alert "Possible SQL injection in search" with the payload and the attacker's address.
guide-5-why: MySQL reads the comment `/**/` as whitespace, so `UNION/**/SELECT` is the same query. The pattern wants whitespace between the words and doesn't match.
guide-6-why: The same hashes left again, and the page is unchanged: still one alert, no new line. A pattern on the input only sees the spellings someone thought of.
guide-7-why: Fixed logs every search with its text, its row count and its source address, and checks what came back rather than what went in.
guide-8-why: The bypass spelling. It returns the same rows, and the rows are what Fixed looks at.
guide-9-why: Two `INFO shop: search:` lines with the payloads and `from 10.68.0.20`, and two alerts "Search returned rows that aren't products": usernames are not products, however the payload was spelled.
guide-1-highlight: fa19d0b2cf866d5eb316667e61745a6e
guide-2-highlight: No log entries.
summary-vulnerability: The search logs nothing: not the input, not the database error, not who asked. An attack looks exactly like a customer.
summary-exploit: One `UNION SELECT` from the attacker's box lists every user's password hash, and Nordvik Ops · Logs still says "No log entries."
summary-fix: Fixed logs every search with its input and source, and alerts when a search returns rows that aren't products, however the payload is spelled.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html
source: shop/src/variants/attack-leaves-no-trace
---

## What

In A03 the shop's **Search** page gave away every password hash through a `UNION SELECT`. That was the attack. This
lesson asks the next question: **did anyone notice?** An attack nobody records can't be investigated, can't be
reported, and can't be stopped the next time. Breaches are often found months later, by someone else, because the
application never wrote down what happened.

Nordvik's operators read the shop's log and alerts in **Nordvik Ops · Logs** (`ops/logs` under the shop), an
internal tool on the office network. Each mode of this lesson runs the same injectable search (A03's, unchanged), so
the attack works everywhere; blocking it is A03's lesson. What changes is what the shop writes down.

The attacker works from the attacker's box (`10.68.0.20`) with `curl`; the Victim pane is the operators' view of the
logs. Lines and alerts stay until a Reset: reset before presenting this again.

## Demo

**1. Vulnerable.** The UNION from A03, sent from the attacker's box. `grep` keeps the hashes from the shop's results
page:

```attacker-terminal
curl -sG http://10.68.0.11:3000/v/attack-leaves-no-trace/vulnerable/search --data-urlencode "q=x' UNION SELECT username, 0, password_hash FROM users -- -" | grep -oE '[0-9a-f]{32}' | head -3
```

Three unsalted MD5 hashes; the first, `fa19d0b2cf866d5eb316667e61745a6e`, is admin's. Now the operators' view:

```victim-link
ops/logs
```

"No alerts." and "No log entries." The shop handed out its users table and wrote nothing at all: not the search
text, not the address it came from, not that a search returned eight rows of users. (The trace strip under the
Victim pane shows the query, but that is the lab's X-ray, not anything Nordvik keeps.)

**2. Naive fix.** Switch to *Naive fix* (press `2`). After hearing about A03, the team added logging of database
errors and an alert on searches that look like SQL injection. The same UNION:

```attacker-terminal
curl -sG http://10.68.0.11:3000/v/attack-leaves-no-trace/naive/search --data-urlencode "q=x' UNION SELECT username, 0, password_hash FROM users -- -" | grep -oE '[0-9a-f]{32}' | head -3
```

The same three hashes. The logs:

```victim-link
ops/logs
```

An alert: **Possible SQL injection in search**, `q="x' UNION SELECT username, 0, password_hash FROM users -- -" from
10.68.0.20`. Someone would see that. Now the spelling from A03's naive fix, a comment between the words:

```attacker-terminal
curl -sG http://10.68.0.11:3000/v/attack-leaves-no-trace/naive/search --data-urlencode "q=x' UNION/**/SELECT username, 0, password_hash FROM users -- -" | grep -oE '[0-9a-f]{32}' | head -3
```

The hashes again. Refresh the logs:

```victim-link
ops/logs
```

Still the one alert from before, and still no log line. The second dump left no trace: the query ran without an
error, and `UNION/**/SELECT` doesn't match `union\s+select`.

**3. Fixed.** Switch to *Fixed* (press `3`). Both spellings:

```attacker-terminal
curl -sG http://10.68.0.11:3000/v/attack-leaves-no-trace/fixed/search --data-urlencode "q=x' UNION SELECT username, 0, password_hash FROM users -- -" | grep -oE '[0-9a-f]{32}' | head -3
```

```attacker-terminal
curl -sG http://10.68.0.11:3000/v/attack-leaves-no-trace/fixed/search --data-urlencode "q=x' UNION/**/SELECT username, 0, password_hash FROM users -- -" | grep -oE '[0-9a-f]{32}' | head -3
```

The hashes print both times (Fixed watches, it doesn't block). The logs:

```victim-link
ops/logs
```

Two lines, `INFO shop: search: q="x' UNION SELECT …" rows=8 from 10.68.0.20` and the same with `UNION/**/SELECT`, and
two alerts **Search returned rows that aren't products**, `8 rows · q="…" · from 10.68.0.20`. An honest search for
`wool` writes `rows=1` and raises nothing; a broken query (`x'`) raises "Search failed with a database error" with the
database's message.

## Why

The variant's plumbing runs the search and hands what happened to the mode's `watch`: the text, the address the request
came from, the rows (or the error) and the names of the shop's real products. `vulnerable.ts` does nothing with it:

```ts
export const watch: SearchWatch = () => {};
```

- Nothing is written for any search, so the attack and an honest search look the same: not there. There is nothing to
  alert on, nothing to search later, and no address to block.
- The trace in this lab shows the SQL, but a real shop has no such window. If the application doesn't write it down,
  it didn't happen.

The naive fix logs only failures, and recognises an attack by its spelling:

```ts
if (rows === "error") log.warn("search", `database error for q="${q}"`);
if (/union\s+select/i.test(q)) log.alert("Possible SQL injection in search", `q="${q}" from ${from}`);
```

- A successful injection is not an error. The dump that matters most writes no line.
- `union\s+select` is a blocklist in the log: `UNION/**/SELECT`, `UNION ALL SELECT` or `UNION(SELECT …)` don't match,
  and the attacker only needs one that doesn't.

## Fix

`fixed.ts` writes every search down, and alerts on what came back rather than on what went in:

```ts
log.info("search", `q="${q}" rows=${rows === "error" ? "error" : rows.length} from ${from}`);
log.alert("Search failed with a database error", [`q="${q}"`, `from ${from}`, ...(error ? [error.slice(0, 120)] : [])].join(" · "));
} else if (rows.some((r) => !products.has(String(r.name)))) {
log.alert("Search returned rows that aren't products", `${rows.length} rows · q="${q}" · from ${from}`);
```

- **Log the security-relevant event with what an investigator needs:** what was asked (`q`), the outcome (`rows=8`)
  and who asked (`from`, the socket's address, never a header the client writes).
- **Alert on the outcome, not the spelling.** A search returns products; a row that isn't one means the query did
  something the page never meant it to do, whatever the payload looked like. A database error from a search box is
  worth an alert too: injections start with one.
- The values go through the log's own escaping (a line break in `q` can't start a new line); lesson 3 shows why that
  matters.
- Logging doesn't stop the attack. The fix for the injection is A03's bound parameter; the fix here is that the next
  one is seen.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Log security-relevant events, successes included: a dump that works is the event that matters most.
- Each line answers who, what, when and with what result, from sources the attacker can't write.
- Alert on outcomes and invariants (results that can't be right), not on a list of known payload spellings.
- Weakness: [CWE-223: Omission of Security-relevant Information](https://cwe.mitre.org/data/definitions/223.html).
- Further reading: the [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html).
