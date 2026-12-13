---
id: lodash-pollution
category: A06
vulnerability: Outdated server library
title: An old lodash makes a settings import an administrator
target: portal
entry: login
modes: vulnerable, naive, fixed
order: 10
cwe: CWE-1321
severity: 5
severity_reason: One settings import makes every customer of the portal an administrator
reset-before: true
copy: 4
guide-2-field: customer
guide-3-field: secret
guide-3-submit: default
guide-4-field: settings
guide-4-submit: default
guide-7-field: customer
guide-8-field: secret
guide-8-submit: default
guide-9-field: settings
guide-9-submit: default
guide-12-field: settings
guide-12-submit: default
guide-14-field: customer
guide-15-field: secret
guide-15-submit: default
guide-16-field: settings
guide-16-submit: default
guide-1-why: Find the version first. `vulncheck.py` reads the settings service's licence notices, where every build names the libraries it ships, and matches them against an advisory snapshot. lodash 4.17.4 is inside CVE-2018-3721.
guide-2-why: Anna is an ordinary customer. She signs in with her own account.
guide-3-why: Her password. She lands on Account settings: her notifications, the export box and the import.
guide-4-why: Anna pastes settings with a `__proto__` key. The portal merges them into her stored settings with lodash's `merge`, and 4.17.4 follows `__proto__` onto Object.prototype: every object in the process now has `isAdmin: true`.
guide-5-why: The back office checks `user.isAdmin`. Anna's user object has no such property of its own, so it inherits the polluted one, and the customer list opens.
guide-6-why: The team bumped lodash to 4.17.10, the version the old ticket named. The same scan shows it is still inside CVE-2018-16487.
guide-7-why: Sign in again in this mode: each mode has its own sessions.
guide-8-why: The same password.
guide-9-why: The same import. 4.17.10 skips the `__proto__` key, and the page still says "Settings imported.".
guide-10-why: The back office refuses Anna: nothing reached Object.prototype this time.
guide-11-why: Back to the import.
guide-12-why: The other way to Object.prototype: every object's `constructor` is `Object`, and `Object.prototype` is its `prototype`. 4.17.10 still follows that path.
guide-13-why: The back office opens again. Upgrading to a version a ticket named closed one path and left the other.
guide-14-why: Fixed pins lodash 4.17.21. Sign in once more.
guide-15-why: And the password.
guide-16-why: The `constructor.prototype` import. 4.17.21 skips both `__proto__` and a `constructor` that is a function, so the merge only touches Anna's own settings.
guide-17-why: The back office refuses Anna. The import still works: `{"newsletter":false}` turns her newsletter off.
summary-vulnerability: The portal merges the pasted settings with lodash 4.17.4's `merge`, which copies a `__proto__` key onto `Object.prototype`.
summary-exploit: Anna imports `{"__proto__":{"isAdmin":true}}` and the back office opens for her, and for every customer after her.
summary-fix: Fixed pins lodash 4.17.21, past every `merge` advisory; the import code is unchanged.
guide-1-highlight: CVE-2018-3721
guide-5-highlight: Back office · Customers
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Vulnerable_Dependency_Management_Cheat_Sheet.html
source: portal/src/variants/lodash-pollution
---

## What

Account settings in the customer portal has an export box and an import: a customer copies the JSON from one device
and pastes it on another. The portal merges the pasted JSON into the stored settings with **lodash**'s `merge`, the
deep merge almost every Node.js codebase has somewhere. The back office lets in a user whose flag object says
`isAdmin`; only administrators' objects have that property.

The portal's own code is fine. The flaw is in the lodash it pins: an old `merge` copies a `__proto__` key onto
`Object.prototype`, the object every other object inherits from. That is **prototype pollution** through a
**vulnerable and outdated component**. A dependency you never wrote is still your code: its bugs run with your
data and your permissions.

Here the Victim pane is Anna's own browser. Anna is an ordinary customer.

## Demo

**1. Vulnerable.** The attacker first finds the version. Builds publish the libraries they ship and their licences
in a notices file; `vulncheck.py` reads it and matches it against an advisory snapshot:

```attacker-terminal
/opt/tools/vulncheck.py http://10.68.0.12:3000/v/lodash-pollution/vulnerable/third-party-notices.txt
```

`lodash 4.17.4`, and the first line under it: `CVE-2018-3721 high fixed in 4.17.5 merge, mergeWith and
defaultsDeep can be made to modify Object.prototype through __proto__`. Anna signs in. The customer name:

```victim
anna.berg
```

and her password:

```victim
midsommar-pole-7
```

Account settings: "Invoice reminders: on, Newsletter: on, Language: English", the export box with the same as JSON,
and the import. Anna pastes her own settings:

```victim
{"__proto__":{"isAdmin":true}}
```

"Settings imported." The trace shows `settings: imported keys __proto__`. Then the back office:

```victim-link
admin
```

"Back office · Customers": every customer's name and address, Anna's included. The trace shows `back office: opened
by anna.berg`. `Object.prototype` belongs to the process, so it is not only Anna: Erik, signing in afterwards, gets
the same back office. Only a restart clears it (Reset before you present this lesson again).

**2. Naive fix.** After an audit, someone bumped lodash to 4.17.10, the version the old ticket named. Switch to
*Naive fix* (press `2`) and scan it:

```attacker-terminal
/opt/tools/vulncheck.py http://10.68.0.12:3000/v/lodash-pollution/naive/third-party-notices.txt
```

`lodash 4.17.10`: CVE-2018-3721 is gone, but `CVE-2018-16487 high fixed in 4.17.11` is still there. Sign in:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The same import:

```victim
{"__proto__":{"isAdmin":true}}
```

"Settings imported.", and the back office:

```victim-link
admin
```

"You do not have access to the back office." 4.17.10 skips a `__proto__` key. But it is not the only way to
`Object.prototype`. Back to Account settings:

```victim-link
account
```

Every plain object's `constructor` is `Object`, and `Object.prototype` is `Object`'s `prototype`:

```victim
{"constructor":{"prototype":{"isAdmin":true}}}
```

"Settings imported." The trace shows `settings: imported keys constructor`.

```victim-link
admin
```

"Back office · Customers" again.

**3. Fixed.** Switch to *Fixed* (press `3`), where lodash is 4.17.21. Its scan prints `no known advisories`. Sign in:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The `constructor.prototype` import:

```victim
{"constructor":{"prototype":{"isAdmin":true}}}
```

"Settings imported.", and the back office:

```victim-link
admin
```

"You do not have access to the back office." The import still does its job: `{"newsletter":false}` shows
"Newsletter: off", and the export box gives it back for the next device.

## Why

The import is one line of the portal's own code, the same in every mode (`settings.ts`):

```ts
return merge(stored, JSON.parse(text)) as Prefs;
```

and the back office trusts the user object it is handed:

```ts
if (!user.isAdmin) return forbidden(res);
```

Neither line is wrong on its own. What decides is the lodash the mode installs, `vulnerable.package.json`:

```json
"lodash": "4.17.4"
```

- `JSON.parse('{"__proto__":{…}}')` gives an object with an *own* key named `__proto__`. lodash 4.17.4's
  `baseMergeDeep` reads the target's value for that key with `object[key]`, and `stored["__proto__"]` is
  `Object.prototype`. The merge then writes `isAdmin: true` into it.
- A property lookup walks the prototype chain. A customer's user object has no `isAdmin` of its own, so
  `user.isAdmin` finds the polluted one. Every object in the process, of every user, now says it is an administrator.
- An object that is checked for a property it only *sometimes* has (`isAdmin`, `role`, `debug`, `shell`) is the
  classic way a pollution becomes an exploit, a "gadget". In many real cases the gadget is an option of a child
  process, and the pollution becomes remote code execution; in this lab each mode runs in a process with no right to
  start one.

The naive fix, `naive.package.json`:

```json
"lodash": "4.17.10"
```

4.17.5 added a guard, and 4.17.10 still has it:

```js
function safeGet(object, key) {
  return key == '__proto__'
    ? undefined
    : object[key];
}
```

It names one key. `stored["constructor"]` is `Object`, and `Object["prototype"]` is `Object.prototype` again, so the
merge reaches it in two steps that never say `__proto__` (CVE-2018-16487). The version in the ticket was the fix for
the ticket's advisory, not for the library's flaw.

## Fix

Fixed pins lodash 4.17.21, outside every `merge` advisory in the snapshot:

```json
"lodash": "4.17.21"
```

- **Upgrade to the advisory's "fixed in" version or later, for every advisory.** CVE-2018-3721 was fixed in
  4.17.5, CVE-2018-16487 in 4.17.11, and the later lodash advisories in 4.17.12, 4.17.19 and 4.17.21. A ticket that
  names one CVE fixes one CVE; a scanner run against the new version shows what is left.
- **Know what you run.** A lockfile pins the exact version and its hash (`npm ci` installs what it says), and a
  dependency scanner (`npm audit`, Dependabot, OSV, retire.js) reads it on every build, not once a year.
- **Merge untrusted JSON into nothing that matters.** Copy only known keys (`newsletter`, `language`), or parse
  into `Object.create(null)`, or validate with a schema that rejects unknown keys; `Object.freeze(Object.prototype)`
  at start-up turns a pollution into an error.
- **Check own properties.** `Object.hasOwn(user, "isAdmin")` or a role read from the database decides from the user's
  own data, never from whatever the prototype chain offers.

4.17.21's guard covers both paths:

```js
function safeGet(object, key) {
  if (key === 'constructor' && typeof object[key] === 'function') {
    return;
  }

  if (key == '__proto__') {
    return;
  }

  return object[key];
}
```

The diff below is the real change between the vulnerable and the fixed manifest:

## Recap

- A library's bug is your bug: an old lodash `merge` turned a settings import into administrator rights.
- Prototype pollution writes to `Object.prototype` through `__proto__` or `constructor.prototype`; every object then
  inherits the attacker's properties.
- Upgrade past every advisory's "fixed in" version, pin it in the lockfile, and scan on every build: a version
  someone remembered from a ticket can still be inside the range.
- Never decide on a property an object only sometimes has; check own properties, and merge untrusted input into
  known keys only.
- Weakness: [CWE-1321: Improperly Controlled Modification of Object Prototype Attributes ('Prototype Pollution')](https://cwe.mitre.org/data/definitions/1321.html),
  in a component that is [CWE-1104: Use of Unmaintained Third Party Components](https://cwe.mitre.org/data/definitions/1104.html).
- Further reading: the [OWASP Vulnerable Dependency Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Vulnerable_Dependency_Management_Cheat_Sheet.html)
  and the [Prototype Pollution Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Prototype_Pollution_Prevention_Cheat_Sheet.html).
