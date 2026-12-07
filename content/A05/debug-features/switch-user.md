---
id: debug-switch-user
category: A05
vulnerability: Debug features
title: The developer toolbar lets any customer become the admin
target: shop
entry: login
modes: vulnerable, naive, fixed
order: 30
cwe: CWE-489
severity: 5
severity_reason: Any signed-in customer becomes the shop's admin
guide-1-field: customer
guide-2-field: secret
guide-2-submit: default
guide-5-field: customer
guide-6-field: secret
guide-6-submit: default
guide-9-field: customer
guide-10-field: secret
guide-10-submit: default
guide-1-why: Any customer account will do. The attacker signs in as an ordinary customer, here Anna Berg.
guide-2-why: Her password. My account opens, and along the bottom of the page runs a strip that a shop should not have, a developer toolbar.
guide-3-why: The strip's Profiler link. The profiler lists the request, its queries, every user with their role, and under Security, "Switch user: on, for any signed-in user".
guide-4-why: The Security panel's own recipe, on any page. The shop starts a new session as admin and opens the back office, "Welcome back, admin".
guide-5-why: The naive fix switched the toolbar off. Sign in again in this mode:
guide-6-why: The same password. Each mode has its own sessions. No strip along the bottom this time.
guide-7-why: The profiler's address: the shop's plain "Not found", as for any address it does not have. The toolbar and its profiler are gone.
guide-8-why: The same switch. The listener is a separate feature, and nobody switched it off: the back office again, "Welcome back, admin".
guide-9-why: Fixed has no debug tools in production, switch user included. Sign in once more:
guide-10-why: And the password.
guide-11-why: The same switch: My account, as Anna. The parameter means nothing here, like any unknown parameter, and an admin gets the page as without it too.
summary-vulnerability: The dev toolbar and `?_switch_user=` stay on in production, and the switch works for any signed-in user.
summary-exploit: Anna adds `?_switch_user=admin` to an address and the back office opens as admin.
summary-fix: The toolbar is off and switching does not exist: `_switch_user` means nothing.
guide-4-highlight: Welcome back, admin
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Attack_Surface_Analysis_Cheat_Sheet.html
source: shop/src/variants/debug-switch-user
---

## What

The shop was deployed with its **developer toolbar** still on, the kind Symfony's web profiler, Django Debug
Toolbar or Laravel Debugbar add in development. A strip along the bottom of every page shows the status, the
time and the queries, and links to a profiler with everything about the request. The toolbar's framework also
has **switch user** (impersonation): add `?_switch_user=<name>` to any address and you become that user. It is
meant for support staff, and it was left open to every signed-in user.

A tool for the developer's own machine has gone to production with its features on. This is **active debug
code**: debug features in production, here one that turns any customer into the shop's admin.

Here the Victim pane is the attacker's own browser, signed in as an ordinary customer (Anna Berg).

## Demo

**1. Vulnerable.** Sign in as Anna. The customer name:

```victim
anna.berg
```

and her password:

```victim
midsommar-pole-7
```

My account opens, and along the bottom runs **Dev toolbar · 200 · … ms · Switch user: on ·
Profiler**. Open the profiler:

```victim-link
_debug/
```

Four panels: the request, the database's queries, every user with their role (`admin` among them), and
**Security**: "Switch user: on, for any signed-in user. Add `?_switch_user=<customer name>` to any
address." Take the advice, on any page:

```victim-link
account?_switch_user=admin
```

The back office opens: **Welcome back, admin**, with the shop's revenue, every order and every customer. The
trace strip shows `switch user: anna.berg → admin (allowed: any signed-in user)`.

**2. Naive fix.** Switch to *Naive fix* (press `2`) and sign in again:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

No strip along the bottom. The profiler:

```victim-link
_debug/
```

"Not found", the shop's plain answer for any address it does not have: the toolbar and its profiler are off. The switch, though, is not part of the toolbar:

```victim-link
account?_switch_user=admin
```

**Welcome back, admin** again. Nothing on the page advertises it any more, but the attacker already knows the
parameter, and so does anyone who has used the framework: it is in its documentation.

**3. Fixed.** Switch to *Fixed* (press `3`) and sign in:

```victim
anna.berg
```

```victim
midsommar-pole-7
```

The same switch:

```victim-link
account?_switch_user=admin
```

**Welcome back, anna.berg**: My account, as if the parameter were not there. Anna is still signed in as herself,
and the trace shows `switch user: anna.berg → admin refused (switching is off)`. The admin gets the same: in
production nobody switches users, so no link or page can change who is signed in, and no answer tells the
attacker that a listener was ever there.

## Why

`vulnerable.ts` runs the shop with the toolbar on and lets anyone switch:

```ts
toolbar: true,
canSwitch: () => true,
```

- The toolbar is built for the developer at their own machine. In production its reader is whoever opens the
  page, and the profiler hands them the queries, the users and the security settings: a map of the app.
- `canSwitch: () => true` is the role check left at its default. Switching only asks for a session, and any
  customer can make one, so any customer can become any user, the admin included.
- The switch leaves no audit log the shop's staff see: the session simply becomes the admin's.

The naive fix switched the toolbar off and left the listener:

```ts
toolbar: false,
canSwitch: () => true,
```

- Hiding a feature is not removing it. The strip and the profiler only advertised the switch; the listener
  answers on every page whether or not anything links to it.
- Framework features are public knowledge. `_switch_user` is in the framework's documentation, so an attacker
  tries it whether a page mentions it or not.

## Fix

`fixed.ts` keeps the toolbar off and switches switch user off too:

```ts
toolbar: false,
canSwitch: false,
```

- **Debug tools off in production.** Toolbars, profilers and debug consoles belong in development
  dependencies and development configuration, and the production build should not contain them at all. Check
  the deployment, not only the code.
- **No switch user in production.** The parameter means nothing, for customers and admins alike. A switch
  started by a GET can also be started by any page the admin visits (a link or an image is enough), so even an
  admin-only switch is a risk. If support must see what a customer sees, build it as a separate, logged support
  feature: a POST with a CSRF token, a reason, and an audit log the staff can read.
- **Know what the framework turns on.** Every feature a framework enables by default is attack surface: list
  them, and switch off what production does not use.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- A developer toolbar in production hands out the app's queries, users and settings, and its features with
  them.
- Switching the toolbar off is not enough when a debug feature, such as switch user, listens on its own.
- No impersonation in production; a support view is its own feature, behind a POST, a CSRF token and an audit
  log.
- Keep debug tools out of the production build; review what the framework enables by default.
- Weakness: [CWE-489: Active Debug Code](https://cwe.mitre.org/data/definitions/489.html).
- Further reading: the [OWASP Attack Surface Analysis Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Attack_Surface_Analysis_Cheat_Sheet.html).
