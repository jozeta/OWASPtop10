---
id: cmdi-eval
category: A03
vulnerability: Command injection
title: A calculator that runs PHP code
target: intranet
entry: finance/calculator
modes: vulnerable, naive, fixed
order: 180
cwe: CWE-95
severity: 5
severity_reason: Runs any PHP code on the intranet server
guide-1-field: expr
guide-1-submit: default
guide-2-field: expr
guide-2-submit: default
guide-4-field: expr
guide-4-submit: default
guide-5-field: expr
guide-5-submit: default
guide-3-field: expr
guide-3-submit: default
guide-1-why: The calculator runs `eval('return ' . $expr . ';')`, so the expression is PHP code. `shell_exec('id')` runs `id` in a shell, and its output comes back as "the result".
guide-2-why: PHP needs no shell to read the server: `scandir` lists the application's own source folder, and `implode` joins the names into one line.
guide-3-why: The naive fix refuses expressions that name a function that runs commands: "Calculations can't call functions." Nothing runs.
guide-4-why: The naive fix refuses names such as `shell_exec`. But PHP calls a function whose name is a string, and `'shell_ex' . 'ec'` builds that string at run time, where the regular expression never looks.
guide-5-why: Fixed never runs the expression: it parses numbers, `+ - * /`, brackets and `%` itself, so a function call is not a calculation it knows.
summary-vulnerability: The Quick calculator passes the expression to PHP's `eval`, so a function call runs as code instead of failing as arithmetic.
summary-exploit: `shell_exec('id')` as the expression returns `uid=33(www-data)` as the result, and `scandir` lists the intranet's PHP files.
summary-fix: The expression is parsed as arithmetic by `nordvik_arith` and never evaluated, so a function call is just text it refuses.
guide-1-highlight: uid=33(www-data)
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Injection_Prevention_Cheat_Sheet.html
source: intranet/src/variants/cmdi-eval
---

## What

Finance has a **Quick calculator** on the intranet: type `1250 * 1.25` (an amount with 25 % VAT) or
`412 * 2.5` (412 km at 2.50 SEK), press Calculate, and the page shows the result. Somebody noticed
that PHP already knows arithmetic, so the code hands the expression to PHP itself:
`eval('return ' . $expr . ';')`.

`eval` does not run "a calculation". It runs PHP code, and the expression is now part of the program.
PHP code is not a shell command, but PHP can run one with `shell_exec`, read any file the web server
can read, and call any function it has. This is **code injection**, and it is at least as bad as
command injection: the attacker writes code in the application's own language, inside its process.

## Demo

**1. Vulnerable.** First the calculator as Finance uses it: press the *VAT 25 %* example. The page
shows `= 1562.5`. Now type a function call instead of a number:

```victim
shell_exec('id')
```

`= uid=33(www-data) gid=33(www-data) groups=33(www-data)`. PHP ran `shell_exec('id')`, which ran `id`
in a shell on the intranet server, and returned its output as "the result". The trace shows the code
PHP evaluated: `eval: return shell_exec('id');`. It needs no shell at all to read the server's files:

```victim
implode(' ', scandir('/var/www/src'))
```

The page lists the PHP files the intranet runs, `app.php` and `layout.php` among them.

**2. Naive fix.** Switch to *Naive fix* (press `2`) and send the first payload again:

```victim
shell_exec('id')
```

The page now says "Calculations can't call functions." The developer refused expressions that contain the names of
the functions that run commands. But PHP can call a function whose name is a string, and a string
can be put together from pieces:

```victim
('shell_ex' . 'ec')('id')
```

`= uid=33(www-data)…` again. Neither `'shell_ex'` nor `'ec'` is on the list; PHP joins them and calls
`shell_exec`.

**3. Fixed.** Switch to *Fixed* (press `3`) and try the first payload again:

```victim
shell_exec('id')
```

"That isn't a calculation we can do.", and nothing runs; the split name gets the same answer. The examples still work, and so do brackets, a minus sign
and per cent: `200 * 25%` is `= 50`.

## Why

`vulnerable.php` turns the input into code:

```php
$result = (string) eval('return ' . $expr . ';');
```

- `eval` compiles its string as PHP and runs it with the full power of the application. Whoever
  writes `$expr` writes part of the program: function calls, file reads, network connections.
- The developer meant `$expr` to be arithmetic. PHP has no idea: an expression is any PHP
  expression, and a function call is an expression.

`naive.php` refuses some function names first:

```php
if (preg_match('/\b(system|exec|shell_exec|passthru|popen|proc_open|eval|assert)\b|`/i', $expr)) {
```

- A list of names is a blocklist, and PHP has thousands of functions: `file_get_contents`,
  `scandir`, `mail`, `fsockopen`. The list will always be short of one.
- It can't even stop the ones it names. `('shell_ex' . 'ec')('id')` calls `shell_exec` without the
  word ever appearing in the input: PHP calls a function from a string at run time, and a regular
  expression only sees the text before it runs.

## Fix

`fixed.php` never runs the expression. It reads it as arithmetic:

```php
try {
    $result = (string) nordvik_arith($expr);
} catch (InvalidArgumentException) {
    nordvik_trace($req->variant, $req->mode, 'note', 'not arithmetic: ' . $expr);
    return cmdi_calculator_page($req, $expr, null, CMDI_CALCULATOR_FAILED);
}
```

- **Parse, don't evaluate.** `nordvik_arith` (in `arith.php`) is a small parser for exactly what
  the calculator needs: numbers, `+ - * /`, brackets, a minus sign and per cent, at most 200
  characters. It reads the text one token at a time and computes the result itself. A letter, a
  quote or a `(` after a name is not in its grammar, so `shell_exec('id')` is a syntax error, not a
  call.
- **An allowlist by construction.** The parser does not look for dangerous things; it accepts only
  the few things it understands. There is nothing to forget, and no way to assemble a name, because
  names don't exist in its language.
- **Errors are refusals.** Division by zero and numbers out of range throw, and the page says it
  can't do that calculation.
- **No `eval` anywhere.** The same goes for its relatives: `assert` with a string, `create_function`,
  `preg_replace` with `/e`, `include` of a path the user picks. When a feature seems to need one, it
  needs a parser or a fixed list of choices instead.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Never pass input to `eval` or anything else that runs code (`new Function` and `vm` in Node.js,
  `eval` and `exec` in Python). Code injection runs the attacker's code inside your application.
- For expressions, write or use a parser that accepts only the grammar you need.
- A blocklist of function names fails: the language can build any name at run time.
- Weakness: [CWE-95: Improper Neutralization of Directives in Dynamically Evaluated Code ('Eval Injection')](https://cwe.mitre.org/data/definitions/95.html).
- Further reading: the [OWASP Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Injection_Prevention_Cheat_Sheet.html).
