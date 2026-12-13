---
id: dependency-confusion
category: A08
vulnerability: Dependency confusion
title: An internal package name resolved from the public registry
target: intranet
entry: deploy
modes: vulnerable, naive, fixed
order: 50
needs: vendors, registry, builder
cwe: CWE-427
severity: 5
severity_reason: A package anyone can publish runs inside Nordvik's build and reads its deploy token
reset-before: true
guide-1-why: Anna asks the public npm registry for the name of Nordvik's internal package. `{"error":"Not found"}`: nobody has published `nordvik-pdf-utils` there, so the name is free for anyone to take.
guide-2-why: Her own package under that name: version `1.99.0`, higher than any internal one, and a `postinstall` script, `node report.js`, that npm runs on every machine that installs it. It prints `id`, the host name and the build's deploy token.
guide-3-why: `npm publish` with her own account on the public registry. `+ nordvik-pdf-utils@1.99.0`: the name is hers now, as far as the public registry knows.
guide-4-why: IT's Deploy page on Nordvik's intranet. It builds the internal app `invoice-export`: the build server runs npm against Nordvik's own registry, which also proxies the public one.
guide-5-why: An ordinary deploy of `main`. The build log shows npm installing `nordvik-pdf-utils@1.99.0` and running its `postinstall`: `uid=1000(node)`, `builder` and the deploy token, inside Nordvik's build.
guide-6-why: The naive fix pins the direct dependency to exactly `1.2.0`. Anna's `1.99.0` is still on the public registry: one registry for everyone.
guide-7-why: The Deploy page in the naive mode.
guide-8-why: This build installs `nordvik-pdf-utils@1.2.0`, Nordvik's own, and its dependency `nordvik-fonts@2.0.3`. No report: the pin held for the package it names.
guide-9-why: `nordvik-pdf-utils@1.2.0` asks for `nordvik-fonts@^2.0.0`, an open range. Anna publishes `nordvik-fonts@2.99.0` the same way.
guide-10-why: The same deploy again. Now `nordvik-fonts@2.99.0` comes from the public registry and its `postinstall` prints the same report: pinning one name left its dependencies open.
guide-11-why: Fixed uses the scope `@nordvik`, and Nordvik owns that scope on the public registry. Anna's publish of `@nordvik/pdf-utils` answers `403`: the name is not hers to take.
guide-12-why: The Deploy page in the fixed mode.
guide-13-why: `npm ci` installs exactly the lockfile's `@nordvik/pdf-utils@1.2.0` and `@nordvik/fonts@2.0.3`, each checked against its integrity hash, from Nordvik's own storage. No report.
guide-5-field: branch
guide-5-submit: default
guide-8-field: branch
guide-8-submit: default
guide-10-field: branch
guide-10-submit: default
guide-13-field: branch
guide-13-submit: default
summary-vulnerability: The build installs the internal `nordvik-pdf-utils` by name, so a higher version on the public registry wins and its install script runs.
summary-exploit: The attacker publishes `nordvik-pdf-utils@1.99.0`, and its `postinstall` prints the build's `id` and deploy token in the log.
summary-fix: Fixed uses the `@nordvik` scope on Nordvik's own registry and installs from a lockfile with `npm ci`.
guide-5-highlight: DEPLOY_TOKEN=DEMO-DEPLOY-TOKEN-NOT-REAL
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/NPM_Security_Cheat_Sheet.html
source: builder/src/variants/dependency-confusion
---

## What

Nordvik's developers share code between their apps as npm packages that never leave the company:
`nordvik-pdf-utils` makes the PDF invoices, and it uses `nordvik-fonts`. They live on Nordvik's own npm registry
([Verdaccio](https://verdaccio.org/docs/uplinks), as many companies run it). That registry also **proxies the public
npm registry**, so the same `npm install` gets both the internal packages and everything public. For a name it
holds, it lists the public registry's versions too, and npm takes the highest version the range allows.

IT deploys the internal app `invoice-export` from the intranet's **Deploy** page: the build server installs the
app's dependencies with npm, and the page shows the build's log. A build holds the secrets a deploy needs, here the deploy token
in `DEPLOY_TOKEN`.

This is **dependency confusion**: the build asks for a package by a name that exists inside the company and is free in
public, and a registry that looks in both places takes the attacker's. The attacker is outside Nordvik with an account
on the public registry; she knows the two internal names from a lockfile Nordvik once pushed to a public repository.
Her package runs one script at install time, `report.js`, which prints `id`, the host name and `DEPLOY_TOKEN` to the
build log: nothing interactive, nothing sent anywhere.

## Demo

**1. Vulnerable.** The attacker asks the public registry for Nordvik's internal package name:

```attacker-terminal
curl -s http://registry.npmjs.example/nordvik-pdf-utils
```

`{"error":"Not found"}`. Nobody has published that name publicly. Her package takes it:

```attacker-terminal
cat /opt/payloads/a08/nordvik-pdf-utils/package.json
```

`"version": "1.99.0"`, higher than anything Nordvik has, and `"postinstall": "node report.js"`: npm runs that script
on every machine that installs the package. She publishes it with her own account:

```attacker-terminal
npm publish /opt/payloads/a08/nordvik-pdf-utils
```

`+ nordvik-pdf-utils@1.99.0`. Now IT deploys, as on any other day:

```victim-link
deploy
```

The Deploy page, with the branch `main`. IT presses **Deploy**:

```victim
main
```

The build log: `> nordvik-pdf-utils@1.99.0 postinstall`, `> node report.js`, then the report:
`uid=1000(node) gid=1000(node) groups=1000(node)`, `builder` and `DEPLOY_TOKEN=DEMO-DEPLOY-TOKEN-NOT-REAL`. npm even
warns that a package has install scripts "not yet covered by allowScripts", after it ran them. `npm ls` shows
`nordvik-pdf-utils@1.99.0`: the attacker's package, inside Nordvik's build, with its secrets.

**2. Naive fix.** Switch to *Naive fix* (press `2`). The team pins the package to the exact version it built with,
`1.2.0`. The attacker's `1.99.0` is still on the public registry:

```attacker-terminal
curl -s http://registry.npmjs.example/nordvik-pdf-utils
```

`"dist-tags":{"latest":"1.99.0"}`. IT deploys:

```victim-link
deploy
```

```victim
main
```

No report. `npm ls` shows `nordvik-pdf-utils@1.2.0` and under it `nordvik-fonts@2.0.3`: Nordvik's own. The pin held,
for the one name it names. But `nordvik-pdf-utils@1.2.0` asks for `nordvik-fonts@^2.0.0`, and the attacker knows
that name too:

```attacker-terminal
npm publish /opt/payloads/a08/nordvik-fonts
```

`+ nordvik-fonts@2.99.0`. The next deploy:

```victim
main
```

`> nordvik-fonts@2.99.0 postinstall`, and the same report. The tree is `nordvik-pdf-utils@1.2.0` with
`nordvik-fonts@2.99.0` under it: a pin covers the version you wrote down, not the versions your dependencies ask for.

**3. Fixed.** Switch to *Fixed* (press `3`). Nordvik's packages now live under Nordvik's own scope, `@nordvik`, and
Nordvik owns that scope on the public registry too. The attacker tries to claim the name:

```attacker-terminal
npm publish /opt/payloads/a08/nordvik-pdf-utils-scoped
```

`npm error code E403`: `You do not have permission to publish "@nordvik/pdf-utils".` IT deploys:

```victim-link
deploy
```

```victim
main
```

`$ npm ci`, and no report: `npm ls` shows `@nordvik/pdf-utils@1.2.0` and `@nordvik/fonts@2.0.3`, exactly the
lockfile's, each checked against its hash. The internal registry serves `@nordvik` from its own storage and never asks
the public one for it.

## Why

`vulnerable.ts` names the internal package without a scope, with an open range:

```ts
"nordvik-pdf-utils": "^1.2.0",
```

and the internal registry proxies every name it does not own outright to the public one:

```yaml
'**':
  access: $all
  proxy: npmjs
```

- An unscoped name belongs to whoever publishes it first on the public registry. Nordvik never published
  `nordvik-pdf-utils` there, so the attacker could.
- The registry merges the two: for `nordvik-pdf-utils` it offers the internal `1.2.0` and the public `1.99.0`, and
  `^1.2.0` accepts both. npm picks the highest. Nothing marks which registry a version came from.
- `npm install` runs a package's `postinstall` as the build's user, with the build's environment. Code from the public
  registry ran inside Nordvik and read `DEPLOY_TOKEN`; on the `build` network it could also reach the registry and the
  intranet.

The naive fix pins the direct dependency:

```ts
"nordvik-pdf-utils": "1.2.0",
```

- `1.2.0` is resolved exactly, but its own `nordvik-fonts@^2.0.0` is still a range over a merged list. Every
  dependency in the tree is a name someone could publish.
- Without a lockfile, every build resolves the tree again, from whatever the registries offer today.

## Fix

`fixed.ts` gives Nordvik's packages a scope, maps that scope to Nordvik's registry, and installs from a lockfile:

```ts
"@nordvik/pdf-utils": "1.2.0",
npmrc: "registry=http://10.70.0.20:4873/\n@nordvik:registry=http://10.70.0.20:4873/\n",
command: ["npm", "ci"],
```

- **A scope you own, everywhere.** `@nordvik/*` is registered to Nordvik on the public registry, so nobody else can
  publish under it, and the internal registry serves it from its own storage only (its `'@nordvik/*'` rule has no
  `proxy`). The `.npmrc` sends every `@nordvik` name to Nordvik's registry.
- **A lockfile, installed with `npm ci`.** `package-lock.json` names each package's exact version, the URL it came from
  and its `integrity` hash. `npm ci` installs exactly that, fails if `package.json` and the lockfile disagree, and
  refuses a tarball whose hash differs (`EINTEGRITY`). A new public version changes nothing until someone updates the
  lockfile on purpose, in a reviewed change.
- **Fewer install scripts.** `npm ci --ignore-scripts` (or npm's `allowScripts` list) stops a dependency's lifecycle
  scripts from running at all; the packages that really need one are allowed by name.
- **Secrets the install never sees.** The deploy token is needed for the deploy, not for `npm install`: give it to the
  step that uses it. A build network that reaches only its registry (here, `build`) limits what code that does run can
  reach.
- Registries that support it can also stop merging: an internal package name is served from the internal source
  only, whatever the public one offers.

The diff below is the real change between the vulnerable and the fixed code:

## Recap

- Give internal packages a scope your organisation owns on the public registry, and map that scope to your own
  registry.
- Never let a proxy registry merge public versions into an internal name.
- Commit a lockfile and build with `npm ci`: exact versions and integrity hashes, for the whole tree, not only the
  direct dependencies.
- Treat install scripts as code you run: turn them off where you can, and keep secrets out of the install step.
- Weakness: [CWE-427: Uncontrolled Search Path Element](https://cwe.mitre.org/data/definitions/427.html), and
  [CWE-829: Inclusion of Functionality from Untrusted Control Sphere](https://cwe.mitre.org/data/definitions/829.html).
- Further reading: the [OWASP NPM Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/NPM_Security_Cheat_Sheet.html),
  the [OWASP Software Supply Chain Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Software_Supply_Chain_Security_Cheat_Sheet.html),
  npm's [scopes](https://docs.npmjs.com/cli/v11/using-npm/scope) and [`npm ci`](https://docs.npmjs.com/cli/v11/commands/npm-ci).
