---
id: path-traversal
category: A01
vulnerability: Path traversal
title: A policy viewer that opens any file on the server
target: intranet
entry: hr/policies
modes: vulnerable, naive, fixed
order: 80
cwe: CWE-22
severity: 4
severity_reason: Reads any file the web server can read: staff salaries, system files
guide-1-why: The page as staff use it: the name in `?doc=` is joined onto the policies folder and the file is shown under the list.
guide-2-why: Four `../` climb out of the policies folder to `/`, then into `/etc`: the server's account list, the classic proof that any readable file can be read.
guide-3-why: The same request from the attacker box: no session needed, just the link.
guide-4-why: The naive fix allows only names that end in `.txt`. `../` still climbs out, and HR's restricted folder next door is full of `.txt` files: every salary.
guide-5-why: Fixed keeps only the file name and accepts only a policy the folder has: "We couldn't find that document."
guide-6-why: The salaries path is refused the same way: the same answer as a name that doesn't exist.
guide-7-why: Both payloads from the attacker box: `404` each.
notes-what: Ask the room who has written a "download a file by name" feature. Everyone has. Then point at the address bar of the HR page and say the word "doc" out loud.
notes-1: Keep it boring on purpose. Click the travel policy so the room sees a normal page before anything goes wrong.
notes-2: Count the four climbs out loud, then pause when root appears. This file is harmless, which is why every pentester starts with it.
notes-3: Same request, no browser, no sign-in. Say that a link with a parameter is already an API.
notes-fix: Land one idea: look the name up among the files you serve. Cleaning the path is the second choice.
notes-recap: Close on the extension check. Ask what else ends in .txt on a server, then hand over to the next lesson.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html
source: intranet/src/variants/path-traversal
guide-2-highlight: root:x:0:0:root:/root:/bin/bash
summary-vulnerability: HR → Policies joins `?doc=` onto the policies folder as it is, so `../` climbs out and the viewer opens any file the web server can read.
summary-exploit: `doc=../../../../etc/passwd` shows the server's system accounts, starting with `root:x:0:0`, in the intranet's own document viewer.
summary-fix: Fixed keeps only `basename($doc)`, opens it only if the policies folder lists that file, and checks with `realpath` that it stays inside.
---

## What

Nordvik's staff intranet has an HR page, **Policies**: the employee handbook, the travel policy and
the holiday calendar. Click one and the address becomes `hr/policies?doc=travel-policy.txt`. Behind
it the PHP code joins that name onto the policies folder, `/var/www/data/policies/`, and shows the
file.

A file name is a path, and a path can climb: `..` is the folder above. If `doc` is
`../../../../etc/passwd`, the joined path walks out of the policies folder, up to `/`, and down into
`/etc`. The viewer reads whatever file the web server's user can read: the system's files, the app's
own code, and HR's restricted folder, which sits right next to the policies. This is **path
traversal** (or directory traversal), and it is broken access control: the page decides what you may
read by what it links to, not by what it opens.

## Demo

**1. Vulnerable.** First the page as staff use it. Open the travel policy:

```victim-link
hr/policies?doc=travel-policy.txt
```

The document appears under the list. Now replace the name with a path that climbs four folders up
(`policies`, `data`, `www`, `var`) and into `/etc`:

```victim-link
hr/policies?doc=../../../../etc/passwd
```

The viewer shows `/etc/passwd`, the server's list of system accounts, starting with
`root:x:0:0:root:/root:/bin/bash`. It is a harmless file that every Linux system has and every user
may read, which is exactly why it is the classic proof: if it appears, any readable file can. The
trace strip shows the path the code opened: `file: /var/www/data/policies/../../../../etc/passwd`.

**2. The same from the attacker box.** The page is an ordinary link with a `doc` parameter:

```attacker-terminal
curl -s 'http://intranet:8080/v/path-traversal/vulnerable/hr/policies?doc=../../../../etc/passwd' | grep -o 'root:x:[^<]*'
```

**3. Naive fix.** Switch to *Naive fix* (press `2`) and open the `/etc/passwd` link above again.
The page says "Only policy documents (.txt) can be opened." The developer saw `/etc/passwd` in the
incident report and allowed only names that end in `.txt`. But `../` still works, and the folder
next to the policies is HR's restricted one, full of `.txt` files:

```victim-link
hr/policies?doc=../hr-restricted/salaries-2026.txt
```

Every employee's monthly salary, from the CEO down. The name ends in `.txt`, so it passes. The
trace shows `file: /var/www/data/policies/../hr-restricted/salaries-2026.txt`.

**4. Fixed.** Switch to *Fixed* (press `3`) and try both payloads:

```victim-link
hr/policies?doc=../../../../etc/passwd
```

```victim-link
hr/policies?doc=../hr-restricted/salaries-2026.txt
```

Each one is "We couldn't find that document.", the same answer as a name that doesn't exist, and the
three policies still open from the list. From the attacker box, both answer `404`:

```attacker-terminal
for d in ../../../../etc/passwd ../hr-restricted/salaries-2026.txt; do curl -s -o /dev/null -w "%{http_code} $d\n" "http://intranet:8080/v/path-traversal/fixed/hr/policies?doc=$d"; done
```

The trace shows only paths inside the policies folder, and `refused: …` for the rest.

## Why

`vulnerable.php` joins the name onto the folder as it is:

```php
static fn (string $doc): array => [NORDVIK_POLICIES . '/' . $doc, null],
```

- The developer meant `$doc` to be a file name. To the file system it is a path: `/` separates
  folders, `..` goes up one, and a path that starts in the policies folder can end anywhere.
- The folder in front is no boundary. `/var/www/data/policies/../../../../etc/passwd` is simply
  `/etc/passwd`, written the long way.
- The code reads the file as the web server's user, so the only limit is what that user may read.

The naive fix checks how the name ends:

```php
static fn (string $doc): array => str_ends_with($doc, '.txt')
    ? [NORDVIK_POLICIES . '/' . $doc, null]
```

- It checks how the name ends, not where the path leads. An extension says nothing about where a
  file is. `../hr-restricted/salaries-2026.txt` ends in
  `.txt` and is outside the folder.
- It is a blocklist in disguise: it stops the one file in the report, `/etc/passwd`, and every other
  `.txt` on the server, a backup, an export, another department's folder, still opens.

## Fix

`fixed.php` keeps only the file name, and accepts it only if the policies folder has that file:

```php
$name = basename($doc);
$known = array_diff(scandir(NORDVIK_POLICIES) ?: [], ['.', '..']);
if (!in_array($name, $known, true)) {
```

Then it checks where the path really leads before reading it:

```php
$real = realpath($path);
if (is_link($path) || $real === false || !str_starts_with($real, NORDVIK_POLICIES . '/')) {
```

- **Map a name to a known file.** The best fix is an allowlist: the request names a document, and
  the server looks it up among the files it means to serve. `basename` drops every folder, so `../`
  is gone, and a name that isn't one of the policies is simply not found. If you can, use ids
  (`?doc=3`) and keep the paths on the server entirely.
- **If a path must be built, resolve it and check the prefix.** `realpath` resolves `..` and
  symlinks to the real path (and returns `false` for a file that doesn't exist, which is the 404
  page here, never a PHP warning). Check that the result starts with the folder **and its trailing
  slash**: without the `/`, `/var/www/data/policies-old/x.txt` would pass a check for
  `/var/www/data/policies`.
- **Refuse symlinks.** A link inside the folder can point anywhere, and `realpath` follows it to
  wherever that is. The prefix check catches a link that leads out; `is_link` also refuses links
  themselves, so a link in the folder can never be a way out.
- **The same answer for every refusal.** "We couldn't find that document." is the 404 a missing
  file gets, so the answer doesn't tell an attacker which paths exist.
- **And least privilege.** The web server's user should not be able to read HR's restricted
  folder at all. That limits the damage of the next bug, but it is not the fix for this one.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Never join a request value onto a folder and open the result. Map names or ids to the files you
  mean to serve.
- If you must build a path, `realpath` it and check the folder prefix with its trailing slash, and
  refuse symlinks.
- An extension check is not a location check: `../` works with any extension.
- Refuse with the same 404 as a missing file, and keep the web server's file permissions minimal.
- Weakness: [CWE-22: Improper Limitation of a Pathname to a Restricted Directory ('Path Traversal')](https://cwe.mitre.org/data/definitions/22.html).
- Further reading: the [OWASP Input Validation Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html)
  and OWASP's [Path Traversal](https://owasp.org/www-community/attacks/Path_Traversal) attack page.
