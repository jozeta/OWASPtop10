---
id: exposed-git
category: A05
vulnerability: Exposed files
title: The handbook's .git folder keeps its admin password
target: intranet
entry: index.php
modes: vulnerable, naive, fixed
order: 40
cwe: CWE-527
severity: 4
severity_reason: The source's history gives the handbook's admin password, still valid
guide-6-field: editor
guide-7-field: secret
guide-7-submit: default
guide-13-field: editor
guide-14-field: secret
guide-14-submit: default
guide-17-field: editor
guide-18-field: secret
guide-18-submit: default
guide-1-why: ffuf asks the handbook for 17 names that deployments often leave behind. Two answer 200, .git/HEAD and .git/config: the web root is a git checkout.
guide-2-why: The folder itself, in the browser: Apache lists it, "Index of …/.git". HEAD, config, objects, refs. The whole repository is there to download.
guide-3-why: git-dumper downloads every object the listing and the refs point to, and checks the files out again: the handbook's source, with its history.
guide-4-why: Every commit that added or removed admin_password. The first, from 2019, has the editor's password in config.php. In 2021 it moved out of the repository, but nobody changed it.
guide-5-why: The handbook's own admin page, linked from its front page.
guide-6-why: The editor name, from the same config.php.
guide-7-why: The password from the 2019 commit. It still works: Handbook admin, "Signed in as handbook", and HR's draft salary review at the top of the drafts.
guide-8-why: The naive fix blocks .git in Apache. The same wordlist: .git is gone, but handbook-backup.tar.gz answers 200.
guide-9-why: The folder that was listed a moment ago: the handbook's own "Page not found". Apache refuses .git now.
guide-10-why: The deploy script's backup of the checkout, unpacked. It is the whole folder, .git included.
guide-11-why: The same history, from the backup: the 2019 commit with the password.
guide-12-why: Handbook admin, in this mode.
guide-13-why: The editor name again.
guide-14-why: The same old password: Handbook admin and the salary draft again.
guide-15-why: Fixed serves only the built site and refuses every dotfile and archive. The wordlist finds nothing at all.
guide-16-why: Handbook admin, to try the password anyway.
guide-17-why: The editor name.
guide-18-why: The password from the history: "Wrong editor name or password.". It was changed when it left the repository, so the history holds nothing that works.
summary-vulnerability: Apache serves the handbook's whole checkout, `.git` folder included, so its history is public.
summary-exploit: `git-dumper` rebuilds the repository, the log shows the 2019 admin password, and it still signs in.
summary-fix: Only a built `public/` folder is served, and dotfiles and archives answer 404.
guide-1-highlight: .git/HEAD
guide-4-highlight: Midnattsol-Handbook-19
guide-7-highlight: Salary review 2022
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html
source: intranet/src/variants/exposed-git
---

## What

Nordvik's **staff handbook** is a small PHP site on the intranet. IT deploys it the quick way: `git pull`
straight into the folder Apache serves. So the web root is a git checkout, and next to the pages sits
`.git`, the whole repository with every version of every file ever committed.

Anyone who can reach the site can download that folder and rebuild the source, history included. Here the
history has a password that was removed from the code years ago but never changed. Leftovers like this, a
`.git` folder, a `.env` file or a backup archive in the web root, are among the most common findings on real
web servers, and scanners look for them first.

Here the Victim pane is the attacker's own browser: someone on the office network with no staff account.

## Demo

**1. Vulnerable.** In the terminal, try a short list of files that deployments leave behind against the
handbook:

```attacker-terminal
ffuf -s -mc 200 -w /opt/wordlists/a05-leftovers.txt -u http://intranet:8080/v/exposed-git/vulnerable/FUZZ
```

Two hits, `.git/HEAD` and `.git/config`: the site is a git checkout. Look at the folder itself:

```victim-link
.git/
```

"Index of /v/exposed-git/vulnerable/.git": Apache lists the folder, so every file in it is a link. This page
is Apache's own, not the handbook's, and the trace strip stays quiet while the files are downloaded: no
application code ran. `git-dumper` downloads the repository and checks it out again:

```attacker-terminal
rm -rf ~/handbook-vulnerable && git-dumper http://intranet:8080/v/exposed-git/vulnerable/.git/ ~/handbook-vulnerable
```

Now the history. Which commits added or removed `admin_password`?

```attacker-terminal
git --no-pager -C ~/handbook-vulnerable log -p -S admin_password
```

Two. In 2021, "Read the admin password from the server, not the repo" took the password out of
`config.php`. The first commit, "Staff handbook site" from 2019, put it in:
`'admin_password' => 'Midnattsol-Handbook-19',`. Removing a line from the code does not remove it from the
history, and nobody changed the password. The handbook's front page links its admin page:

```victim-link
admin/
```

Sign in with the editor name from `config.php`:

```victim
handbook
```

and the password from 2019:

```victim
Midnattsol-Handbook-19
```

**Handbook admin**, "Signed in as handbook". At the top of the drafts: "Salary review 2022 (HR only,
draft)", with the budget and the management's new salaries. The trace shows `handbook: editor signed in`.

**2. Naive fix.** Switch to *Naive fix* (press `2`). Someone noticed and made Apache refuse `.git`. The same
wordlist:

```attacker-terminal
ffuf -s -mc 200 -w /opt/wordlists/a05-leftovers.txt -u http://intranet:8080/v/exposed-git/naive/FUZZ
```

`.git` is gone from the hits, but `handbook-backup.tar.gz` answers. The folder that was listed before:

```victim-link
.git/
```

The handbook's "Page not found". The archive is the deploy script's backup of the checkout, left next to it:

```attacker-terminal
mkdir -p ~/naive && curl -s http://intranet:8080/v/exposed-git/naive/handbook-backup.tar.gz | tar xz -C ~/naive
```

It unpacks to `handbook/`, with `.git` inside. The same question to its history:

```attacker-terminal
git --no-pager -C ~/naive/handbook log -p -S admin_password
```

The same two commits, the same password. Handbook admin:

```victim-link
admin/
```

```victim
handbook
```

```victim
Midnattsol-Handbook-19
```

Handbook admin and the salary draft, as before.

**3. Fixed.** Switch to *Fixed* (press `3`). The wordlist once more:

```attacker-terminal
ffuf -s -mc 200 -w /opt/wordlists/a05-leftovers.txt -u http://intranet:8080/v/exposed-git/fixed/FUZZ
```

Nothing: Apache serves only the built site, and no dotfile or archive. Try the password from the history
anyway:

```victim-link
admin/
```

```victim
handbook
```

```victim
Midnattsol-Handbook-19
```

"Wrong editor name or password." The password was changed when it left the repository, so whatever the
history still holds opens nothing. The editor signs in with the new one.

## Why

`vulnerable.conf` points Apache at the checkout itself, and lets it list folders:

```apache
Alias "/v/exposed-git/vulnerable" "/var/www/handbook/vulnerable"
    Options +Indexes
```

- The web root is the working copy, so `.git` is served like any other folder. The listing only makes it
  easier: with it off, `.git/HEAD` and the object names in `.git/` files are enough for git-dumper.
- A repository is the whole history. A password deleted in a later commit is still in the first one, and
  `git log -S` finds it in a second.
- The real mistake is the password that was never changed. Once a secret has been in a repository, assume
  it is known: anyone who ever cloned it, every backup, every CI log and every fork has it.

The naive fix blocks the one folder someone noticed:

```apache
RedirectMatch 404 "^/v/exposed-git/naive/\.git(/.*)?$"
```

- It is a deny-list of one name. The deploy script also writes a backup archive of the checkout next to
  it, and the archive carries `.git` inside, so the same history is one download away.
- The web root is still the checkout, so the next leftover (`.env`, `config.php~`, `dump.sql`) is served
  too. Scanners try all of these.

## Fix

`fixed.conf` serves only the built site and refuses what never belongs on a web server:

```apache
Alias "/v/exposed-git/fixed" "/var/www/handbook/fixed/public"
RedirectMatch 404 "^/v/exposed-git/fixed/(.*/)?\."
RedirectMatch 404 "(?i)^/v/exposed-git/fixed/.*(\.(tar\.gz|tgz|tar|gz|zip|7z|bak|old|orig|sql|swp)|~)$"
```

- **Serve a build, not a checkout.** The deploy copies the site into `public/` and Apache's root is that
  folder: no `.git`, no `config.php`, no backups. Settings and secrets stay outside the web root.
- **Refuse dotfiles and archives anyway.** A second lock for the next mistake: `.git`, `.env`, `.htpasswd`
  and every backup, editor leftover (`~`, `.orig`) or dump answer 404, in any letter case.
- **Rotate a secret that was ever committed.** The fix that matters most here is not in Apache: the
  editor's password was changed when it moved out of the repository, so the history holds nothing that
  works. Rewriting history does not help once anyone has a copy.
- **Keep secrets out of repositories from the start.** Read them from the server's environment or a
  secrets manager, and scan commits for them (a pre-commit hook, gitleaks in CI).

The diff below is the real change between the vulnerable and the fixed configuration:

## Recap

- Never deploy with `git pull` into the web root: serve a built folder that holds only what the site needs.
- Refuse dotfiles, backups and archives at the web server, whatever the deploy does.
- A secret that was ever committed is leaked: change it, then remove it from the code.
- Look for leftovers the way attackers do: a short wordlist against your own servers finds them in seconds.
- Weakness: [CWE-527: Exposure of Version-Control Repository to an Unauthorized Control Sphere](https://cwe.mitre.org/data/definitions/527.html).
- Further reading: the [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html).
