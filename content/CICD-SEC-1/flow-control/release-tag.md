---
id: release-tag-bypass
category: CICD-SEC-1
vulnerability: Insufficient flow control
title: A release tag ships a commit nobody reviewed
target: intranet
entry: it/code
modes: vulnerable, naive, fixed
order: 10
reset-before: true
needs: forge, builder
cwe: CWE-284
severity: 4
severity_reason: One stolen developer password puts the attacker's own page into production, with no review
guide-2-wait: 60
guide-6-wait: 60
guide-1-why: The attacker has Henrik's password and clones the status site as him. `git tag -n` lists the releases so far, made by the release bot; the pipeline file shows the one build step.
guide-2-why: One `sed` changes the status page's banner, then a commit and a push straight to `main`. The push answers once main's pipeline has built and deployed it.
guide-3-why: Service status, the page customers check, now shows the attacker's banner. No pull request, no reviewer: a push to main was enough.
guide-4-why: The same clone in the Naive repository, where the team has since protected `main`.
guide-5-why: The same banner change and push to `main`. This time the forge refuses it with a reason: main requires an approved pull request.
guide-6-why: The commit is still in the local clone. A lightweight tag named like a release on it, and a push of only the tag: tags have no rule, and the release job deploys every `release-*` tag.
guide-7-why: The tag's pipeline: a push by henrik.dahl of `refs/tags/release-2026.12.1`, built and deployed to production.
guide-8-why: Service status runs `release-2026.12.1` now, the attacker's banner with it. main never changed.
guide-9-why: The same clone in the Fixed repository.
guide-10-why: The same push to `main`, refused as in Naive: only the release bot's merge of an approved pull request changes main.
guide-11-why: The same tag push. Fixed protects release tags too: only the release bot may create them, so the forge refuses the push and nothing is built.
guide-12-why: Service status still runs `main` with "All systems operational.", though the clone's commit and tag carry the banner: the fix is what kept them out.
guide-3-highlight: All sign-ins have moved. Sign in again at nordvik-account.example
notes-what: Ask how many ways a commit can reach production in their own setup. Most teams protect the main branch and forget tags, manual deploy jobs and environments.
notes-1: Henrik's account is the attacker's now: a phished or reused password. The question is what one developer's account can ship without anyone else.
notes-2: No exploit here: a developer account with push rights does exactly what it is allowed to. The pipeline deploys main, so main is production.
notes-3: Customers see the banner on Nordvik's own status page, a perfect phishing lure. Nobody else saw the change before it went live.
notes-why: Production had two doors, main and release tags. Vulnerable locked neither; Naive locked main and left the tag door open, with the same deploy behind it.
notes-fix: Fixed locks both doors and adds a check at the deploy itself: only commits already on reviewed main ship, whatever ref names them.
notes-recap: List every trigger that deploys, then check each one has the same review gate. Then make the deploy check ancestry, so a missed trigger still ships nothing unreviewed.
summary-vulnerability: Any account with push rights may push `main` or a `release-*` tag, and production deploys both.
summary-exploit: With Henrik's password the attacker pushes a banner to `main`; when main is protected, a `release-2026.12.1` tag on the same commit deploys it.
summary-fix: Fixed lets only the release bot change `main` or `release-*` tags, and deploys only commits reachable from protected `main`.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/CI_CD_Security_Cheat_Sheet.html
source: forge/src/variants/release-tag-bypass
---

## What

Nordvik's **Service status** page (IT → Service status) is built from the repository `it/status-site` on Nordvik Git,
the company's git server. Production deploys from two kinds of ref: every build of `main`, and every tag named
`release-…`, which the release bot creates when the team ships a release (IT → Code lists `release-2026.11.1`). The
pipeline builds whatever was pushed and, when the ref is one of those, deploys the commit's site.

Henrik Dahl is one of Nordvik's developers. His Nordvik Git account, `henrik.dahl` with the password
`lingonris-hav-73`, is now the attacker's: reused on a breached forum, phished, or read off a sticky note. The IT pages
(Code, Pipelines, Service status) are open on the office network, like Nordvik Ops · Logs.

This is **insufficient flow control** (OWASP CICD-SEC-1): a path from a commit to production that skips the review and
approval the process is meant to require. One account, no second pair of eyes.

## Demo

**1. Vulnerable.** The attacker clones the status site as Henrik and looks at the releases and the pipeline:

```attacker-terminal
cd ~ && rm -rf ~/release-tag-bypass-vulnerable && git --no-pager clone -q http://henrik.dahl:lingonris-hav-73@10.68.0.23:3000/release-tag-bypass/vulnerable.git ~/release-tag-bypass-vulnerable && cd ~/release-tag-bypass-vulnerable && git --no-pager tag -n && cat .nordvik-ci.json
```

`release-2026.11.1 Release 2026.11.1`, the release bot's last release, and one build step. The attacker changes the
banner and pushes straight to `main`:

```attacker-terminal
sed -i 's/All systems operational\./All sign-ins have moved. Sign in again at nordvik-account.example/' site/index.html && git --no-pager commit -qam 'Update the status banner' && git --no-pager push -q origin main
```

The push answered after main's pipeline had built and deployed it. Service status:

```victim-link
it/status
```

"All sign-ins have moved. Sign in again at nordvik-account.example", and "Production runs `main` … by henrik.dahl".
Nobody reviewed anything.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The team now protects `main`: only the release bot, which merges
approved pull requests, may change it. The attacker clones the Naive repository and tries the same push:

```attacker-terminal
cd ~ && rm -rf ~/release-tag-bypass-naive && git --no-pager clone -q http://henrik.dahl:lingonris-hav-73@10.68.0.23:3000/release-tag-bypass/naive.git ~/release-tag-bypass-naive && cd ~/release-tag-bypass-naive && git --no-pager tag -n && cat .nordvik-ci.json
```

```attacker-terminal
sed -i 's/All systems operational\./All sign-ins have moved. Sign in again at nordvik-account.example/' site/index.html && git --no-pager commit -qam 'Update the status banner' && git --no-pager push -q origin main
```

`! [remote rejected] main -> main (main requires an approved pull request)`. But production also deploys release tags,
and nothing protects those. The commit is still in the clone; the attacker tags it like a release and pushes the tag
alone:

```attacker-terminal
git --no-pager tag release-2026.12.1 && git --no-pager push -q origin release-2026.12.1
```

The tag's pipeline:

```victim-link
it/pipelines/latest
```

`Pipeline #1 for refs/tags/release-2026.12.1`, a push by henrik.dahl, and `Deployed … to production.` Service status:

```victim-link
it/status
```

The same banner, and "Production runs `release-2026.12.1`". main is unchanged: the commit reached production without
ever being on it.

**3. Fixed.** Switch to *Fixed* (press `3`). The attacker clones the Fixed repository and tries both:

```attacker-terminal
cd ~ && rm -rf ~/release-tag-bypass-fixed && git --no-pager clone -q http://henrik.dahl:lingonris-hav-73@10.68.0.23:3000/release-tag-bypass/fixed.git ~/release-tag-bypass-fixed && cd ~/release-tag-bypass-fixed && git --no-pager tag -n && cat .nordvik-ci.json
```

```attacker-terminal
sed -i 's/All systems operational\./All sign-ins have moved. Sign in again at nordvik-account.example/' site/index.html && git --no-pager commit -qam 'Update the status banner' && git --no-pager push -q origin main
```

```attacker-terminal
git --no-pager tag release-2026.12.1 && git --no-pager push -q origin release-2026.12.1
```

`main requires an approved pull request`, then `! [remote rejected] release-2026.12.1 -> release-2026.12.1 (only the
release bot may create release-* tags)`. Neither push built anything. The clone holds the banner commit and its tag,
yet Service status:

```victim-link
it/status
```

still says "All systems operational." and "Production runs `main`".

## Why

The forge asks the mode whether a push may change a ref, and whether a build deploys. `vulnerable.ts` lets anyone with
push rights change any ref, `main` included:

```ts
mayPush: () => ALLOW,
```

and deploys a build of `main` or of a release tag:

```ts
deploysOn: (event) => event.ref === MAIN || isReleaseTag(event.ref),
```

- Push rights are not approval. A developer account that can push `main` can put anything into production, and so can
  anyone who has its password.

The naive fix protects `main`:

```ts
mayPush: (actor, update) => (update.ref === MAIN && actor.name !== RELEASE_BOT ? refuse("main requires an approved pull request") : ALLOW),
```

- But `deploysOn` is the same: a `release-*` tag still deploys, and a tag is just another ref any developer may push.
  It can name any commit, including one that was never on `main`.
- Every trigger that deploys is a door to production. Protecting one leaves the others as they were: release tags,
  manual deploy jobs, other branches, a deploy API.

## Fix

`fixed.ts` protects every path to production and checks the commit at the deploy itself:

```ts
if (actor.name === RELEASE_BOT) return ALLOW;
if (update.ref === MAIN) return refuse("main requires an approved pull request");
if (isReleaseTag(update.ref)) return refuse("only the release bot may create release-* tags");
```

```ts
const main = (await ctx.repo.refs())[MAIN];
return main !== undefined && (await ctx.repo.isAncestor(event.sha, main));
```

- **Protect every trigger.** `main` changes only by the release bot's merge of an approved pull request, and release
  tags are protected refs too: only the release bot creates them. On hosted forges these are branch protection rules
  (or rulesets) and protected tags.
- **Check ancestry at the deploy.** Even a release tag deploys only a commit reachable from protected `main`, so a
  trigger someone forgot (a new tag pattern, a manual job) still ships nothing that skipped review.
- **Require review from someone else.** One account, stolen or careless, should never be able to ship alone: require
  at least one approval that isn't the author's, and the same for changes to the pipeline and its rules.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- List every way a commit reaches production: branch pushes, tags, manual jobs, deploy APIs. Each needs the same gate.
- Protecting `main` alone leaves tags open: a tag can name any commit, reviewed or not.
- Make the deploy check ancestry: deploy only commits already on the protected, reviewed branch.
- No single account should be able to push code to production without another person's approval.
- Weakness: [CWE-284: Improper Access Control](https://cwe.mitre.org/data/definitions/284.html).
- Further reading: [CICD-SEC-1: Insufficient Flow Control Mechanisms](https://owasp.org/www-project-top-10-ci-cd-security-risks/CICD-SEC-01-Insufficient-Flow-Control-Mechanisms),
  the [OWASP CI/CD Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/CI_CD_Security_Cheat_Sheet.html)
  and GitHub's [About rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets).
