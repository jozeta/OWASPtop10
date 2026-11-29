---
id: ssrf-file-read
category: A10
vulnerability: Local files
title: A logo import that reads the worker's own files
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 70
cwe: CWE-918
severity: 4
severity_reason: Reads the fetch worker's own files
copy: 3
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-3-field: logo
guide-3-submit: default
guide-4-field: logo
guide-4-submit: default
guide-8-field: customer
guide-9-field: secret
guide-9-submit: default
guide-10-field: logo
guide-10-submit: default
guide-11-field: logo
guide-11-submit: default
guide-15-field: customer
guide-16-field: secret
guide-16-submit: default
guide-17-field: logo
guide-17-submit: default
guide-18-field: logo
guide-18-submit: default
guide-19-field: logo
guide-19-submit: default
guide-20-field: logo
guide-20-submit: default
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html
source: fetcher/src/variants/ssrf-file-read
---

## What

The Company logo page is the one from the cloud metadata lesson: a customer pastes the address of an
image, Nordvik's fetch worker downloads it, and when the answer is not an image the page **shows what
came back**. The worker does the download with `curl`, and `curl` is not a web client only: it speaks
a long list of protocols, and one of them is `file://`. Hand it `file:///etc/passwd` and it does not
open a connection at all. It reads the file **from the worker's own disk** and returns the bytes as if
a web server had sent them.

So the logo import is also a file reader. `/etc/passwd` proves it. The prize is
`/proc/self/environ`: on Linux that file is the environment of the process reading it, and an
application's environment is where its secrets usually are, because that is where the twelve-factor
way of configuring a service puts them. Here the worker's environment holds the Ledgerly API key it
uses to talk to the accounting service. Every value in the lab's worker is fake and says so.

## Demo

**1. Vulnerable.** In the Victim pane, sign in as Anna Berg, an ordinary customer. Her username:

```victim
anna.berg
```

and her password:

```victim
midsommar-pole-7
```

She lands on Company logo. Paste a link that is a file, not a web address:

```victim
file:///etc/passwd
```

"That link is not an image", and below it the worker's account list, starting `root:x:0:0:root`. Now
the worker's environment:

```victim
file:///proc/self/environ
```

The variables of the process are separated by NUL characters, which the page shows as `·`: the
`PATH`, the worker's `HOSTNAME`, its listening address, and `LEDGERLY_API_KEY=DEMO-LEDGERLY-API-KEY-NOT-REAL`.
With a real key, an attacker could call Ledgerly as Nordvik from anywhere. The same from the attacker
box, signed in as Anna:

```attacker-terminal
curl -s -c ~/vulnerable.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/ssrf-file-read/vulnerable/login -d customer=anna.berg -d secret=midsommar-pole-7
```

```attacker-terminal
curl -s -b ~/vulnerable.jar http://portal:3000/v/ssrf-file-read/vulnerable/account/logo --data-urlencode logo=file:///etc/passwd | grep -o 'root:x:0:0:root' | head -1
```

```attacker-terminal
curl -s -b ~/vulnerable.jar http://portal:3000/v/ssrf-file-read/vulnerable/account/logo --data-urlencode logo=file:///proc/self/environ | grep -o 'LEDGERLY_API_KEY=DEMO-LEDGERLY-API-KEY-NOT-REAL' | head -1
```

The passwd line and then the key print. The trace strip shows the worker's `curl GET file:///…`.

**2. Naive fix.** Switch to *Naive fix* (press `2`) and sign in as Anna again: each mode has its own
sign-in. Her username:

```victim
anna.berg
```

and her password:

```victim
midsommar-pole-7
```

The developer's check: a logo has to be a PNG,
JPEG or GIF file, so the link has to end in one of those extensions. Paste the environment again:

```victim
file:///proc/self/environ
```

"Logos must be PNG, JPEG or GIF files." The check reads the link as text, and it is the whole link
that is tested. But a URL has more parts than a path: after a `#` comes the **fragment**, which
belongs to the client and is never sent to a server. `curl` drops it before it opens anything, so
`file:///proc/self/environ#.png` ends in `.png` for the check and is `file:///proc/self/environ` for
the file system:

```victim
file:///proc/self/environ#.png
```

The environment is back, key and all. The trace says why: `naive filter: the link ends in an image
extension → allowed`. From the attacker box:

```attacker-terminal
curl -s -c ~/naive.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/ssrf-file-read/naive/login -d customer=anna.berg -d secret=midsommar-pole-7
```

```attacker-terminal
curl -s -b ~/naive.jar http://portal:3000/v/ssrf-file-read/naive/account/logo --data-urlencode logo=file:///proc/self/environ | grep -o 'Logos must be PNG, JPEG or GIF files.'
```

```attacker-terminal
curl -s -b ~/naive.jar http://portal:3000/v/ssrf-file-read/naive/account/logo --data-urlencode 'logo=file:///proc/self/environ#.png' | grep -o 'LEDGERLY_API_KEY=DEMO-LEDGERLY-API-KEY-NOT-REAL' | head -1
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

The file links, in lower and upper case, and the
fragment trick all get the same answer:

```victim
file:///etc/passwd
```

```victim
file:///proc/self/environ#.png
```

```victim
FILE:///etc/passwd
```

"We import logos from www.fjallgear.example and www.ledgerly.example." The trace says `fixed: the
scheme file: is not allowed → refused`, and no file was opened. A logo from a site customers do
import from still works:

```victim
http://www.fjallgear.example/img/logo.png
```

"Logo saved". From the attacker box:

```attacker-terminal
curl -s -c ~/fixed.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/ssrf-file-read/fixed/login -d customer=anna.berg -d secret=midsommar-pole-7
```

```attacker-terminal
curl -s -b ~/fixed.jar http://portal:3000/v/ssrf-file-read/fixed/account/logo --data-urlencode logo=file:///etc/passwd | grep -o 'We import logos from www.fjallgear.example and www.ledgerly.example.'
```

```attacker-terminal
curl -s -b ~/fixed.jar http://portal:3000/v/ssrf-file-read/fixed/account/logo --data-urlencode logo=FILE:///etc/passwd | grep -o 'We import logos from www.fjallgear.example and www.ledgerly.example.'
```

```attacker-terminal
curl -s -b ~/fixed.jar http://portal:3000/v/ssrf-file-read/fixed/account/logo --data-urlencode 'logo=file:///proc/self/environ#.png' | grep -o 'We import logos from www.fjallgear.example and www.ledgerly.example.'
```

```attacker-terminal
curl -s -b ~/fixed.jar http://portal:3000/v/ssrf-file-read/fixed/account/logo --data-urlencode logo=http://www.fjallgear.example/img/logo.png | grep -o 'Logo saved.'
```

## Why

`vulnerable.ts` hands the customer's address to curl, whatever it is:

```ts
const r = await runCurl([], url, { follow: true }); // nosemgrep -- intentional demo vulnerability
```

and when the answer is not an image, it passes the text on:

```ts
return { kind: "logo", notImage: { contentType, bytes: r.body.length, text: r.body.subarray(0, 4096).toString("utf8") }, trace }; // nosemgrep -- intentional demo vulnerability
```

- **The address is a command to curl, not only a place.** The scheme in front of the `//` picks the
  protocol, and curl's list is long: `file`, `ftp`, `gopher`, `dict`, `ldap`, `smb` and more. A feature
  that means "download a picture over the web" gets all of them unless it says otherwise. The next
  lesson takes the `gopher` one.
- **A server's files are one scheme away.** `file:///proc/self/environ` needs no network and no
  address to guess. The worker runs as an ordinary user, and an ordinary user can read its own
  environment, its application code and its configuration.
- **The error is the leak**, as before: the page shows "what came back", so the file's text is on the
  screen.

The naive fix tests what the link ends with:

```ts
if (!/\.(png|jpe?g|gif)$/i.test(url)) { // nosemgrep -- intentional demo vulnerability
```

- It tests the string, not what curl will open. The fragment (`#.png`) is part of the string and not
  part of the request. Checking the end of a link is checking something the attacker writes.
- The check asks "does this look like an image?". It never asks the question that matters: "is this a
  place we may fetch from?".

## Fix

`fixed.ts` allows two sites, over `http` and `https`, and nothing else:

```ts
const HOSTS = ["www.fjallgear.example", "www.ledgerly.example"];
```

```ts
const result = await safeFetch(start, { hosts: HOSTS, maxBytes: 512 * 1024 });
```

`safeFetch` (`safe-fetch.ts`) parses the link first and looks at the **parsed** scheme. Only `http:` and
`https:` pass, so `file:`, `FILE:` (the parser lower-cases it) and every other protocol are refused
before a name is resolved or anything is opened: the worker never reaches curl's `file` handling, and
in Fixed it does not use curl at all. It then applies the rest of the policy from the earlier lessons
(exact host name, default port, every DNS answer checked, a connection to the address it checked,
every redirect hop through the same checks). A fragment cannot help an attacker here either: the
check is on the scheme and the host, not on how the link ends.

What comes back is judged as in the cloud metadata lesson: an image only when its first bytes and its
content type agree, and one message, with none of the fetched bytes, for anything else.

The curl options in `curl.ts` (5 seconds, a size limit, no config files) are the lab's own
safety bounds, not part of the lesson, so they are not in the diff. So is the worker's environment,
which holds only fake values; in a real worker it would hold real ones, which is the point of the
lesson.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A server-side fetch is as wide as its client. curl speaks `file://` (the worker's own files),
  `gopher://`, `dict://` and more. Parse the link, allow `http` and `https` by name, and refuse the rest
  before any I/O.
- Secrets in a process environment are readable by anything that can read that process's files:
  `/proc/self/environ`. Keep real secrets out of what a
  fetch worker can read, and give the worker the least access it needs.
- Judge the parsed URL, never its text. A check on the end of a link, a file extension or a content
  hint is a check on something the attacker chooses (fragments, upper case).
- Restricting the client's protocols is a cheap extra layer: curl's `--proto =http,https` (and
  `--proto-redir =http,https` for redirects) makes it refuse every other scheme even if a check in the
  application is wrong. The lab's curl harness does not set it, because the flaw is the lesson.
- Add **deny-by-default egress filtering** and a read-only file system with only what the worker needs
  on it, so a flaw in the application check still has little to read or reach.
- Weakness: [CWE-918: Server-Side Request Forgery (SSRF)](https://cwe.mitre.org/data/definitions/918.html).
- Further reading: the [OWASP Server-Side Request Forgery Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).
