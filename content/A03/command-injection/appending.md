---
id: cmdi-append
category: A03
vulnerability: Command injection
title: A network check that runs any command
target: intranet
entry: it/network
modes: vulnerable, naive, fixed
order: 160
cwe: CWE-78
severity: 5
severity_reason: Runs any command on the intranet server
guide-1-field: host
guide-1-submit: default
guide-2-field: host
guide-2-submit: default
guide-3-field: host
guide-3-submit: default
guide-4-field: host
guide-4-submit: default
guide-6-field: host
guide-6-submit: default
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/OS_Command_Injection_Defense_Cheat_Sheet.html
source: intranet/src/variants/cmdi-append
---

## What

Nordvik's staff intranet has an IT page, **Network check**: type a server's name or address, press
Ping, and the page shows what `ping` printed. Behind it the PHP code builds the text
`ping -c 2 -W 1 <host>` and hands it to a shell.

A shell does not run "the ping command with one argument". It reads a line of shell language, and
that language has separators: `;`, `&&`, `|` and a line break each end one command and start the
next, and `$( )` runs a command and pastes its output in place. If the host can contain them, the
person typing it writes the rest of the command line. This is **OS command injection**, and the
commands run as the web server's own user on the intranet server.

## Demo

**1. Vulnerable.** First the tool as IT uses it: type `10.68.0.11` (the shop) in *Host name or IP
address* and press Ping. Two replies come back. Now add a second command after a semicolon:

```victim
10.68.0.11; id
```

The ping runs as before, and under it a new line: `uid=33(www-data) gid=33(www-data)
groups=33(www-data)`. That is the output of `id`, run on the intranet server as the Apache user.
The other separators work the same way. Each of these prints its own command's output:

```victim
10.68.0.11 && hostname
```

```victim
x | id
```

```victim
$(id -un)
```

The last one is the odd one: the shell runs `id -un` first and pastes `www-data` in as the host, so
the answer hides inside ping's error, `ping: www-data: …`.

**2. The same from the attacker box.** The page is an ordinary form with a `host` parameter, so a
script can drive it:

```attacker-terminal
curl -s -G http://intranet:8080/v/cmdi-append/vulnerable/it/network --data-urlencode "host=10.68.0.11; id" | grep -o 'uid=[^<]*'
```

**3. Naive fix.** Switch to *Naive fix* (press `2`) and send `10.68.0.11; id` again. The page now says
"That host name contains characters we don't allow." The developer read the incident report, which
showed `;`, `&&` and `|`, and refused those three characters. Try the one that was not in the report:

```victim
$(id -un)
```

`ping: www-data: …` again: command substitution has no `;`, `&` or `|` in it. A line break is a
command separator too, and nobody can type one into a single-line field, but anyone can put one in a
link. `%0a` is a line break in a URL:

```victim-link
it/network?host=10.68.0.11%0aid
```

The ping, then `uid=33(www-data)…`. From the attacker box:

```attacker-terminal
curl -s "http://intranet:8080/v/cmdi-append/naive/it/network?host=10.68.0.11%0aid" | grep -o 'uid=[^<]*'
```

**4. Fixed.** Switch to *Fixed* (press `3`) and try every payload above. Each one gets "Enter a host
name or an IPv4 address." and nothing runs. `10.68.0.11` still answers, and a name that does not
exist gets ping's own error. The trace shows the command as an argument list, marked `(no shell)`.

## Why

`vulnerable.php` builds one string and gives it to the shell:

```php
$command = 'ping -c 2 -W 1 ' . $host . ' 2>&1';
$output = shell_exec($command);
```

- `shell_exec` runs `/bin/sh -c "<the string>"`. The string is a program in shell language, and
  `$host` is pasted into the middle of it. Whoever controls `$host` writes part of that program.
- The developer meant `$host` to be one argument. The shell has no idea: it splits the text on
  spaces, ends commands at `;`, `&&`, `|` and line breaks, and runs anything inside `$( )` or
  backticks before it runs ping at all.
- `2>&1` is shell syntax too. The code needs a shell for its own redirection, and that shell
  interprets everything else in the line as well.
- That is why the naive fix failed. It refused `;`, `&` and `|`, the characters someone saw in one
  attack. The shell's language has many more: a line break, `$( )`, backticks, `>` to write files,
  `*` to expand file names. A blocklist has to know all of them, for this exact shell, forever.

## Fix

`fixed.php` does two things. It accepts only what a host looks like:

```php
if (!is_string($host) || !preg_match('/^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/D', $host)) {
    return cmdi_network_page($req, null, 'Enter a host name or an IPv4 address.');
}
```

And it runs ping without a shell:

```php
$argv = ['ping', '-c', '2', '-W', '1', '--', $host];
$process = proc_open($argv, [0 => ['file', '/dev/null', 'r'], 1 => ['pipe', 'w'], 2 => ['redirect', 1]], $pipes);
```

- **No shell: an argument list.** Given an array, `proc_open` starts `ping` directly, and `$host`
  arrives as one argument, whatever it contains. `;` or `$(id)` is just a strange host name that ping
  can't resolve. There is no shell to interpret it. `2 => ['redirect', 1]` replaces the shell's
  `2>&1`.
- **`--` ends the options.** Without it, a host such as `-f` would be read as one of ping's options.
  This is argument injection, the attack that is left once the shell is gone.
- **An allowlist of what a host looks like.** Letters, digits, dots and hyphens, starting with a
  letter or digit (so never an option), at most 253 characters. The `D` modifier makes `$` mean the
  very end of the text; without it, PHP's `$` also matches before a final line break. The check is
  the second layer: the argument list is the fix.
- **Why not `escapeshellarg`?** `'ping -c 2 -W 1 ' . escapeshellarg($host)` quotes the host so the
  shell reads it as one word, and it is the fallback when a command really must go through a shell.
  But it keeps the shell, and every argument you ever add must remember to be escaped. One that
  forgets reopens the hole. It also does nothing against argument injection. With an argument list,
  there is nothing to forget.
- **Better still: no command.** Where PHP can do the job itself (a socket to check a port, a
  library for archives or images), there is no process to inject into.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Never build a shell command line from input. Run programs from an argument list (`proc_open`
  with an array in PHP, `execFile` in Node.js, `subprocess.run([...])` in Python), and end the
  options with `--`.
- Validate input against an allowlist of what it should look like, anchored at both ends. Never use
  a blocklist of "dangerous" characters.
- `escapeshellarg` is a fallback for the rare case that needs a shell, not the fix.
- Weakness: [CWE-78: Improper Neutralization of Special Elements used in an OS Command](https://cwe.mitre.org/data/definitions/78.html).
- Further reading: the [OWASP OS Command Injection Defense Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/OS_Command_Injection_Defense_Cheat_Sheet.html).
