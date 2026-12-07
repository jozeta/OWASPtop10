---
id: path-traversal-filter
category: A01
vulnerability: Path traversal
title: A runbook viewer whose ../ filter can be walked around
target: intranet
entry: it/runbooks
modes: vulnerable, naive, fixed
order: 90
cwe: CWE-22
severity: 4
severity_reason: Reads any file the web server can read, past a filter
guide-1-why: The page as staff use it: the name in `?page=` is joined onto the runbooks folder and the file is shown.
guide-2-why: The pentest's payload. The filter removes every `../`, and what is left, `etc/passwd`, is a name in the runbooks folder that doesn't exist.
guide-3-why: `str_replace` makes one pass. In each `....//` it removes the `../` in the middle, and the characters on both sides close up into a new `../`: the server's account list.
guide-4-why: The naive fix strips `../` until none is left, so the four dots are refused now.
guide-5-why: The runbooks list. One of them, Guest Wi-Fi, has a space in its name.
guide-6-why: The link Guest Wi-Fi carries: `page=guest%2520wifi.md`. The links are encoded twice, so the handler decodes the name once more, after the filter.
guide-7-why: `../` encoded twice. PHP decodes it once to `%2e%2e%2f`, the filter finds no `../` in that, and the decoding after the filter turns it into `../`.
guide-8-why: Fixed decodes first, keeps only the file name and accepts only a runbook the folder has: the four dots are refused.
guide-9-why: The double encoding is refused too: the check sees the name in its final form.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html
source: intranet/src/variants/path-traversal-filter
guide-3-highlight: root:x:0:0:root:/root:/bin/bash
summary-vulnerability: IT → Runbooks removes `../` from `?page=` with one `str_replace` pass, so the pieces around a removed `../` close up into a new one.
summary-exploit: `....//....//....//....//etc/passwd` survives the filter as `../../../../etc/passwd`: the runbook viewer shows the server's system accounts.
summary-fix: Fixed decodes first, keeps only `basename`, accepts a name only if the runbooks folder lists it, and checks with `realpath` that it stays inside.
---

## What

IT's **Runbooks** page on the intranet shows how-tos for staff: VPN setup, a printer reset, a new
laptop, guest Wi-Fi. Click one and the address becomes `it/runbooks?page=vpn-setup.md`; the PHP code
joins that name onto `/var/www/data/runbooks/` and shows the file.

This page has been through a pentest. The report said `../../../../etc/passwd` read the server's
account list, so the developer added a filter: remove every `../` from the name before using it.
The report's payload now fails, the ticket is closed, and the page is still a path traversal. A
filter that edits the input and hopes the result is safe can be walked around, and this lesson does
it twice: once with a four-dot `....//`, and, after the "better" filter, with a `../` that is
encoded twice and only becomes `../` after the filter has looked at it.

## Demo

**1. Vulnerable.** The page as staff use it first:

```victim-link
it/runbooks?page=vpn-setup.md
```

Now the pentest's payload:

```victim-link
it/runbooks?page=../../../../etc/passwd
```

"We couldn't find that runbook." The filter works, it seems. The trace strip shows why: the code
opened `file: /var/www/data/runbooks/etc/passwd`. Every `../` was removed and what was left is a
name in the runbooks folder that doesn't exist.

But `str_replace` makes **one pass** over the string. Write each step as `....//`: the filter
finds the `../` in the middle of it, removes it, and the characters on both sides close up into a
new `../`:

```victim-link
it/runbooks?page=....//....//....//....//etc/passwd
```

`/etc/passwd`, starting with `root:x:0:0:root:/root:/bin/bash`: a harmless file every Linux system
has, the classic proof that any readable file can be read. The trace shows
`file: /var/www/data/runbooks/../../../../etc/passwd`.

**2. Naive fix.** Switch to *Naive fix* (press `2`) and open the four-dot link again:

```victim-link
it/runbooks?page=....//....//....//....//etc/passwd
```

"We couldn't find that runbook." The developer now repeats the strip until no `../` is left, so
`....//` loses its middle, then the `../` it turned into, and nothing remains. The filter is fine
now; the order is not. Look at the runbooks:

```victim-link
it/runbooks
```

**Guest Wi-Fi**'s name has a space. Open it, as clicking it does:

```victim-link
it/runbooks?page=guest%2520wifi.md
```

The address bar shows `page=guest%2520wifi.md`: the links are encoded twice (`%20` is the space,
`%25` is the `%`), so the handler decodes the name once more **after** the filter. Encode the dots
and the slash twice too, `%252e%252e%252f`:

```victim-link
it/runbooks?page=%252e%252e%252f%252e%252e%252f%252e%252e%252f%252e%252e%252fetc/passwd
```

`/etc/passwd` once more, and the trace shows `file: /var/www/data/runbooks/../../../../etc/passwd`.
PHP decodes the query once, the filter sees `%2e%2e%2f` and finds no `../`, and `rawurldecode` then
turns it into `../`.

**3. Fixed.** Switch to *Fixed* (press `3`) and try both bypasses:

```victim-link
it/runbooks?page=....//....//....//....//etc/passwd
```

```victim-link
it/runbooks?page=%252e%252e%252f%252e%252e%252f%252e%252e%252f%252e%252e%252fetc/passwd
```

Each one is "We couldn't find that runbook.", the same answer as a name that doesn't exist, and the
four runbooks still open from the list, Guest Wi-Fi included. The trace shows `refused: …` with the
value as the handler got it, after PHP's one decoding: the double-encoded one arrives as
`%2e%2e%2f…`.

## Why

`vulnerable.php` removes `../` and decodes afterwards:

```php
static fn (string $p): string => rawurldecode(str_replace('../', '', $p)),
```

- `str_replace` replaces the matches it finds in one pass; it doesn't look again at what the
  removal produced. In `....//` it removes the `../` in the middle, and `..` + `/` is a new `../`.
- It is a blocklist that edits the input: the code that opens the file gets something the filter
  never checked.

The naive fix strips until nothing is left:

```php
while (str_contains($p, '../')) {
    $p = str_replace('../', '', $p);
}
return rawurldecode($p);
```

- The loop is a correct `../` remover. But the `rawurldecode` after it changes the string again,
  and `%2e%2e%2f` passes the filter as text and leaves the decoder as `../`.
- Follow `%252e%252e%252f` through the layers. The browser sends it as written: the URL parser
  leaves `%25` in a query alone (and never resolves `..` there). The gateway passes the URI on
  unchanged, and Apache hands the query string to PHP without decoding it. PHP decodes the query
  **once**, as `$_GET` does (the intranet parses it with `parse_str`): `%25` is `%`, so the handler
  gets `%2e%2e%2f…`. The filter finds no `../` in that, and `rawurldecode` turns it into `../`.
- Encoding it once is not enough: `%2e%2e%2f` is already `../` when PHP has parsed the query, and
  the loop removes it.
- Every layer that decodes is one more chance: the filter must see the value exactly as the file
  system will, and here it sees it one decoding too early.
- And `../` is not the only way to name a path: an absolute one (`/etc/passwd`), a backslash on
  Windows, or a symlink inside the folder need no `../` at all.

## Fix

`fixed.php` decodes first, keeps only the file name, and accepts it only if the runbooks folder has
that file:

```php
$name = basename(rawurldecode($p));
$known = array_diff(scandir(NORDVIK_RUNBOOKS) ?: [], ['.', '..']);
if (!in_array($name, $known, true)) {
```

Then it checks where the path really leads before reading it:

```php
$real = realpath($path);
if (is_link($path) || $real === false || !str_starts_with($real, NORDVIK_RUNBOOKS . '/')) {
```

- **Decode once, before validation.** Bring the value into its final form first, then check it,
  then use exactly what you checked. Nothing may change the value between the check and the use.
  This app decodes twice by contract (its links encode the name twice), so the fixed code does both
  decodings, PHP's and `rawurldecode`, before the check.
- **Validate the result, not the input.** Don't edit the input into something "safe": a filter
  that removes or rewrites characters produces a value nobody checked. Check the path you are about
  to open: `realpath` resolves `..` and symlinks, and the result must start with the folder **and
  its trailing slash** (without it, `/var/www/data/runbooks-old/x` would pass).
- **An allowlist beats any filter.** `basename` drops every folder, and the name must be one of the
  runbooks the folder lists. No encoding trick turns `passwd` into `vpn-setup.md`. Better still, use
  ids (`?page=2`) and keep the file names on the server.
- **Refuse symlinks**, and give every refusal the same 404 as a missing file, so the answer tells
  an attacker nothing about which paths exist.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A filter that removes `../` can be walked around: `....//` survives a single pass, and an
  encoded `../` survives any filter that runs before the last decoding.
- Decode once, to the final form, before you validate, and never transform the value after the
  check.
- Validate what you will open (`realpath` plus the folder prefix with its trailing slash), not what
  was sent, and prefer an allowlist of known names or ids to any filter.
- Weakness: [CWE-22: Improper Limitation of a Pathname to a Restricted Directory ('Path Traversal')](https://cwe.mitre.org/data/definitions/22.html);
  see also [CWE-174: Double Decoding of the Same Data](https://cwe.mitre.org/data/definitions/174.html).
- Further reading: the [OWASP Input Validation Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html)
  and OWASP's [Path Traversal](https://owasp.org/www-community/attacks/Path_Traversal) attack page.
