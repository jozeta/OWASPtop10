---
id: history-rewrite-unlogged
category: CICD-SEC-10
vulnerability: Unlogged history rewrite
title: An insider rewrites main and the audit log shows nothing
target: intranet
entry: it/code
modes: vulnerable, naive, fixed
order: 10
reset-before: true
needs: forge, builder
cwe: CWE-778
severity: 3
severity_reason: A developer puts a reviewed-out change back into production and nothing records who did it or that it happened
guide-2-wait: 60
guide-6-wait: 60
guide-10-wait: 60
guide-1-why: Oskar clones the status site with his own account, as any developer would. The log shows his support line, then Henrik's commit that took it out after review.
guide-2-why: `reset --hard HEAD~1` drops Henrik's commit from Oskar's copy, and `push --force` makes main on the server the same. The push answers once main's pipeline has built and deployed it.
guide-3-why: Service status, the page customers check, has Oskar's support line again, the one Henrik's review had removed.
guide-4-why: The Audit log, where IT would see a change to main's history, has nothing: the forge records no ref update at all.
guide-5-why: The same clone in the Naive repository. Naive alerts on a force push, and Oskar knows it.
guide-6-why: The same rewrite as two ordinary updates: push `:main` deletes main, then a plain push creates it again at Oskar's commit. Neither update is a force push.
guide-7-why: The Audit log is still empty. A delete and a create are never "not a fast-forward", so the alert never fires.
guide-8-why: Service status has Oskar's support line again, deployed by oskar.viklund, and nobody was told.
guide-9-why: The same clone in the Fixed repository.
guide-10-why: The same delete and new main. Fixed doesn't block it either: it detects it.
guide-11-why: Two lines with old → new and the actor, and the alert "History of main was rewritten": main's last value, kept across the delete, is not in the new main's history.
guide-1-highlight: Remove the support line: the number is not Nordvik's
guide-4-highlight: No alerts.
notes-what: Ask the room who can rewrite main in their repositories today, and how they would find out. Most teams protect main for most people and log nothing for the few who can still push.
notes-1: Oskar is no outside attacker: a developer with push rights, as every developer on this repository has. The log tells the story he wants gone.
notes-2: Two commands every developer knows. The forge accepts the push, the pipeline builds and deploys, exactly as for an ordinary change.
notes-3: The support number is Oskar's phone. A customer who calls reads him the sign-in code the portal texts them, and he has their account.
notes-4: This is the moment the lesson is about: the change is live and the log is empty. Nobody will look for it.
notes-why: Vulnerable never logs. Naive logs one shape of the attack, the force push, and the same rewrite done another way is invisible.
notes-fix: Fixed records every ref update and asks one question about main: is its last value still in its history? A delete in between doesn't reset the answer.
notes-recap: Log every change to the source of truth, with who, from what and to what, and alert on the dangerous ones by their effect, not by the command that made them. Then protect main so the alert is rarely needed.
summary-vulnerability: The forge records no ref updates; Naive alerts only on a non-fast-forward update, so deleting main and pushing it again raises nothing.
summary-exploit: An insider resets main past Henrik's review fix and pushes; his support line is back in production and the Audit log shows no entry and no alert.
summary-fix: Fixed logs every ref update with old → new and the actor, and alerts when main's last value is no longer in its history, across a delete too.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/CI_CD_Security_Cheat_Sheet.html
source: forge/src/variants/history-rewrite-unlogged
---

## What

Nordvik's **Service status** page (IT → Service status) is built from the repository `it/status-site` on Nordvik Git,
the company's git server, and every build of `main` deploys to production. Every developer on the site may push `main`.
In November the developer Oskar Viklund (`oskar.viklund`) added a phone line for locked-out customers. Henrik Dahl's
review found the number was not Nordvik's: it is Oskar's own phone, and a customer who calls reads him the sign-in code
the portal texts them. Henrik removed the line four days later.

The attacker is Oskar: an insider with his own password, `Myrstack-Gran-46`, and push rights to `main`. He wants his
line back without anyone noticing. IT watches Nordvik Git through the **Audit log** (IT → Audit log, Nordvik Ops ·
Logs), open on the office network like the other IT pages.

This is **insufficient logging and visibility** (OWASP CICD-SEC-10): changes to the source and build systems leave no
record anyone reads, so an attack on the pipeline goes unnoticed.

## Demo

**1. Vulnerable.** Oskar clones the status site and reads its history:

```attacker-terminal
cd ~ && rm -rf ~/history-rewrite-unlogged-vulnerable && git --no-pager clone -q http://oskar.viklund:Myrstack-Gran-46@10.68.0.23:3000/history-rewrite-unlogged/vulnerable.git ~/history-rewrite-unlogged-vulnerable && cd ~/history-rewrite-unlogged-vulnerable && git --no-pager log --format='%h %an: %s'
```

The newest commit is Henrik's "Remove the support line: the number is not Nordvik's", on top of Oskar's. Oskar drops
Henrik's commit and force-pushes `main`:

```attacker-terminal
git --no-pager reset -q --hard HEAD~1 && git --no-pager push -q --force origin main
```

The push answered after main's pipeline had built and deployed it. Service status:

```victim-link
it/status
```

"Locked out of your account? Call Nordvik support on +46 70-174 06 82 …" is back, deployed by oskar.viklund. The
Audit log:

```victim-link
ops/logs
```

"No log entries." and "No alerts.": the forge recorded nothing.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The forge now alerts on a force push. Oskar clones the Naive
repository:

```attacker-terminal
cd ~ && rm -rf ~/history-rewrite-unlogged-naive && git --no-pager clone -q http://oskar.viklund:Myrstack-Gran-46@10.68.0.23:3000/history-rewrite-unlogged/naive.git ~/history-rewrite-unlogged-naive && cd ~/history-rewrite-unlogged-naive && git --no-pager log --format='%h %an: %s'
```

The `--force` push above would raise "Force push" here. Oskar does the same rewrite as two ordinary updates instead:
he deletes `main`, then pushes it again at his own commit:

```attacker-terminal
git --no-pager reset -q --hard HEAD~1 && git --no-pager push -q origin :main && git --no-pager push -q origin main
```

The Audit log:

```victim-link
ops/logs
```

Still "No log entries." and "No alerts.". Service status:

```victim-link
it/status
```

Oskar's support line again, deployed by oskar.viklund.

**3. Fixed.** Switch to *Fixed* (press `3`). The same clone and the same delete and new `main`:

```attacker-terminal
cd ~ && rm -rf ~/history-rewrite-unlogged-fixed && git --no-pager clone -q http://oskar.viklund:Myrstack-Gran-46@10.68.0.23:3000/history-rewrite-unlogged/fixed.git ~/history-rewrite-unlogged-fixed && cd ~/history-rewrite-unlogged-fixed && git --no-pager log --format='%h %an: %s'
```

```attacker-terminal
git --no-pager reset -q --hard HEAD~1 && git --no-pager push -q origin :main && git --no-pager push -q origin main
```

Fixed doesn't refuse the push, and production has the line again. But the Audit log:

```victim-link
ops/logs
```

has `delete refs/heads/main … by oskar.viklund`, then `create refs/heads/main … by oskar.viklund, not a fast-forward
of …`, and the alert "History of main was rewritten": "oskar.viklund set main to …; … is no longer in its history".

## Why

The forge asks the mode what to record for each ref a push changed. `vulnerable.ts` records nothing:

```ts
audit: () => undefined,
```

- main's history is the record of what was reviewed and shipped. A push that changes it is the most important event on
  the forge, and nothing writes it down: not who, not from what, not to what.

The naive fix alerts on the shape of the attack it knows, the force push:

```ts
if (update.kind === "update" && !update.fastForward) {
log.alert("Force push", `${who} force-pushed ${update.ref} (${short(update.old)} → ${short(update.new)})`);
```

- A force push is one way to rewrite a branch. Deleting it and creating it again is two updates, a `delete` and a
  `create`, and neither has an old value to fast-forward from. The rule never sees the rewrite.
- Nothing else is logged, so even with the alert IT can't tell what happened before or after it.

## Fix

`fixed.ts` writes every ref update with its old and new value and the actor, and asks one question about `main`: is
the value it had before still in its history?

```ts
const line = `${update.kind} ${update.ref} ${short(update.old)} → ${short(update.new)} by ${who}`;
const last = ctx.lastMain;
if (last !== null && !(await ctx.repo.isAncestor(last, update.new))) {
log.alert(REWRITTEN, `${who} set main to ${short(update.new)}; ${short(last)} is no longer in its history`);
```

- **Log every change, not the ones you expect.** Each ref update is a line: what, from, to, who. The forge's own record
  of `main`'s last value outlives a delete, so the delete and the new `main` are judged together.
- **Alert on the effect, not the command.** A force push, a delete and a recreate, or any other route: whatever it is, the
  alert fires when a commit `main` had is no longer in its history.
- **Then protect `main`.** Detection tells you it happened; branch protection (no force push, no delete, changes only
  through reviewed pull requests) stops it. Fixed shows the first layer; a real forge needs both, and its audit log
  shipped where the people who can push can't edit it.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Record every change to the source and build systems: ref updates, pipeline edits, permission changes, with who, from
  what and to what.
- Alert on what a change does (main lost a commit), not on one way of doing it (`--force`).
- Protect `main` against force pushes and deletes, and keep the audit log out of reach of the people it records.
- Weakness: [CWE-778: Insufficient Logging](https://cwe.mitre.org/data/definitions/778.html).
- Further reading: [CICD-SEC-10: Insufficient Logging and Visibility](https://owasp.org/www-project-top-10-ci-cd-security-risks/CICD-SEC-10-Insufficient-Logging-And-Visibility)
  and the [OWASP CI/CD Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/CI_CD_Security_Cheat_Sheet.html).
