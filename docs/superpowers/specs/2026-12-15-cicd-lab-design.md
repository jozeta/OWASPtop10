# OWASP Top 10 CI/CD Security Risks lab: design

Date: 2026-12-15. Status: approved by the owner's standing direction ("add 1,2,3 …" with the CI/CD lab building on
A08's builder, registry and build network; "continue with the plans and build, don't stop to ask me questions").
Decisions the owner has not seen are marked **(call)** and recorded as rulings.

## Intent

Most breaches of the last years went through the build: a pull request that ran code with the deploy key, a tag that
shipped to production without review, a contractor's token nobody revoked, a history rewrite nobody noticed. The fifth
lab teaches the OWASP Top 10 CI/CD Security Risks the way the others teach theirs: a real attack on Nordvik's own
pipeline, in Docker, with Vulnerable, Naive and Fixed modes whose Fix diff is the pipeline's real policy code.

## Goals

- A fifth lab, **OWASP Top 10 CI/CD Security Risks**, with the ten categories `CICD-SEC-1` … `CICD-SEC-10` (ids as
  OWASP writes them; the label is the id), registered like the other labs, after the LLM lab.
- **Four lessons of its own** on a new internal git forge and the existing builder, each Vulnerable / Naive / Fixed:
  - `poisoned-pipeline` (CICD-SEC-4 Poisoned Pipeline Execution),
  - `release-tag-bypass` (CICD-SEC-1 Insufficient Flow Control Mechanisms),
  - `stale-contractor-token` (CICD-SEC-2 Inadequate Identity and Access Management),
  - `history-rewrite-unlogged` (CICD-SEC-10 Insufficient Logging and Visibility).
- **Three cross-listed lessons**: `dependency-confusion` (CICD-SEC-3), `exposed-git` (CICD-SEC-6: a password in git
  history), `unsigned-update` (CICD-SEC-9). The rule: a lesson is listed when its attack goes through the build,
  the source repository, the package supply chain or the release artifact.
- CICD-SEC-5, 7 and 8 show "Coming soon" (backlog with the reasons below).

## Non-goals and anti-goals

- No CICD-SEC-7 lesson (an open runner console puts command execution on `nordvik`) and no CICD-SEC-8 lesson (a
  third-party app would need the forge on the `internet` network): both widen containment, which needs the owner
  **(call)**. CICD-SEC-5 overlaps poisoned-pipeline's Fix too much to teach separately in this plan **(call)**.
- No forge on a new published port: the forge's pages are the intranet's IT pages (the Deploy page's pattern), so the
  gateway and the presenter's CSP do not change.
- No server-side git hooks, no code execution on the forge: pushed content is data until the builder runs it, which
  it already does in `dependency-confusion` under its bounds.

## Architecture

- **`forge`** ("Nordvik Git", `targets/forge`, Node 24 + git from a pinned base, profile **`cicd`**, `*locked`, user
  `node`, a healthcheck, resettable, no `ports`):
  - `nordvik` `10.68.0.23`: git smart HTTP (`git http-backend` spawned per request with a narrowed environment,
    `core.hooksPath=/dev/null`, `receive.denyNonFastForwards` and the ref rules decided by the mode), Basic auth from
    a fixed account list; the attacker box pushes here.
  - `build` `10.70.0.23`: a JSON API for the intranet (`FORGE_CLIENTS`: the intranet's `build` address) — repos,
    refs, pull requests, push events, pipelines and their logs — and `GET /archive/<mode>/<sha>.tar` for the builder
    (`git archive`); the forge calls the builder's API on push (a webhook) and stores the build's log.
  - One bare repository per lesson and mode (`<lesson>-<mode>.git`), made in a discarded build stage with fixed
    authors and dates (deterministic shas), copied to tmpfs at start, so Reset restores them.
  - `ip_forward 0`; bounds: a push at most 256 KiB, 20 refs per repo, an archive at most 512 KiB, 50 pipelines per
    repo, a log at most 256 KiB, one push processed at a time per repo.
- **Builder**: builds a forge archive instead of a compiled recipe for the CI/CD lessons (the dependency-confusion
  recipe path stays as it is); the pipeline file `.nordvik-ci.json` (a list of argv steps, at most 10, each at most 512
  bytes) is read from the tree or from `main` as the mode decides; the secrets a build gets come from the mode file's
  `secretsFor({ event, ref, actor })`; `BUILDER_CLIENTS` gains the forge's `build` address. Its bounds (60 s, 256 KiB
  log, the process sweep) are unchanged.
- **Production**: the "deploy" step publishes the built site (static files) to the forge's artifact store, and the
  intranet serves the mode's current release at `it/status` (Nordvik's **Service status** page, HTML/CSS only, a
  strict CSP, no script, no PHP); a defaced banner there is the visible payoff.
- **Intranet pages** (IT menu): **Code** (repos, branches, tags, pull requests), **Pipelines** (runs and logs, the
  Deploy page's pattern), **Audit log** (Nordvik Ops · Logs over the forge's events, the A09 viewer), **Service
  status** (production).
- **Attacker**: `git` with per-mode credentials in `~/.git-credentials` written by fences, and a self-authored
  `~/leaks/contractor-token.txt` per mode for lesson 3.
- Containment ruling **(call)**: the forge listens on `nordvik` (pushes) and `build` (API, archives) with
  `ip_forward 0`. Attacker-controlled bytes reaching the builder through it is the same accepted path as
  `dependency-confusion`'s public npm → Verdaccio → builder; the attacker box gains no route into `build`.

## The lessons

### 1. `poisoned-pipeline` (CICD-SEC-4; CWE-94, severity 5)

The repo `it/status-site` builds on every pull request. The contractor account `ext.mikael` (the attacker's) may push
branches and open pull requests, never to `main`. The build has `DEPLOY_TOKEN`.
- Vulnerable: a pull request's build runs the PR's own `.nordvik-ci.json` with the secrets; a step `sh -c 'echo
  $DEPLOY_TOKEN | base64'` prints it in the PR's log (Pipelines, visible to the PR's author).
- Naive: the pipeline file is read from `main` (protected), but its step `npm test` runs the PR's `package.json`
  script (indirect PPE): the token is printed again.
- Fixed: pull-request builds get no secrets (`secretsFor` gives secrets only to push builds of `main` by an approved
  merge); the PR's log shows an empty token.

### 2. `release-tag-bypass` (CICD-SEC-1; CWE-284, severity 4)

Production deploys from `main` and from tags `release-*`. Henrik Dahl's account is compromised (his password is the
one an earlier lesson recovers, or a fixed lab one given in the What).
- Vulnerable: anyone with push rights may push `main`; a commit that changes the status page's banner deploys.
- Naive: `main` needs an approved pull request, but tags `release-*` deploy with no check: the attacker tags their own
  commit `release-2026.12.1` and production shows their banner.
- Fixed: a deploy happens only for a commit reachable from protected `main` with an approved review; tags are
  protected (only the release bot may create `release-*`).

### 3. `stale-contractor-token` (CICD-SEC-2; CWE-613, severity 4)

A former contractor (`ext.jonas`, offboarded in October) left a personal access token on a laptop that was sold.
- Vulnerable: offboarding did nothing; the laptop's saved password pushes to `main` and the change deploys.
- Naive: the account's password sign-in was disabled (the password push is refused), but personal access tokens are a
  separate check and the laptop's token still pushes.
- Fixed: offboarding disables the account and revokes its tokens; tokens expire after 90 days; the push answers 403.

### 4. `history-rewrite-unlogged` (CICD-SEC-10; CWE-778, severity 3)

An insider with push rights rewrites `main` to drop a commit that removed a backdoor, and the Audit log should show
it.
- Vulnerable: the forge logs nothing about ref updates; the Audit log says "No log entries.".
- Naive: it alerts on a non-fast-forward push ("force push"); deleting `main` and pushing it again is two ordinary
  updates and raises nothing.
- Fixed: every ref update is logged with old → new sha and actor, and any update of `main` that is not a fast-forward
  of its previous value — including a delete and recreate — raises "History of main was rewritten".

`reset-before: true` on lessons 1 to 4 (they change repos, releases or logs).

## Approaches

1. **A forge service of our own (chosen):** small, deterministic, per-mode repos, policy in mode files, UI through the
   intranet. Cost: a new service and profile, about 700 lines with the builder changes.
2. `git http-backend` under the intranet's Apache: cheap, but every intranet code-execution lesson could rewrite the
   repos, there is no pull-request model, and the intranet's tmpfs is 16 MiB.
3. A real forge (Gitea, GitLab): realistic but heavy (hundreds of MiB, a database, its own sign-in and CVE surface),
   slow to reset, and its policy is configuration, not a readable Fix diff.

## Builder-check answers (calls)

1. **The forge owns the pipeline policy.** Each lesson's mode file lives in `targets/forge/src/variants/<lesson>/`
   (the lesson's `source`) and decides everything the lesson teaches: which ref may be pushed by whom, which tokens
   authenticate, which pipeline file runs, which secret names a build gets, whether a build deploys, what the audit
   log records. The builder becomes a runner: the forge calls a new `POST /run` (from `BUILDER_CLIENTS`, i.e. the
   intranet and the forge) with `{ mode, archive sha, steps, secrets: [names] }`; the builder fetches the archive,
   injects only the named secrets from its own table, runs the steps under its existing bounds and returns the log.
   `dependency-confusion`'s `POST /build/<mode>` stays unchanged.
2. **`poisoned-pipeline`'s payoff:** the leaked `DEPLOY_TOKEN` is used. The forge's `nordvik` face offers Nordvik's
   own deploy call, `POST /api/<lesson>/<mode>/deploy` with `Authorization: Bearer <token>` and `{"ref": "<branch>"}`
   (the endpoint the release job calls), so the attacker deploys their branch and **Service status** shows their
   banner. Tokens are per lesson and mode (`DEMO-DEPLOY-<…>-NOT-REAL`, `secret-scan:allow`). No network change: the
   forge already listens on `nordvik`.
3. **`stale-contractor-token`:** the sold laptop's home folder is `~/leaks/jonas-laptop/` per mode, with
   `.git-credentials` (the account's password) and `.config/nordvik/token` (a personal access token). Vulnerable: the
   password push works (plain attack). Naive: the password is refused ("This account is disabled."), the token push
   works (bypass). Fixed: both refused, the token as revoked.
4. **`history-rewrite-unlogged` Fixed detects, it doesn't block** (A09's owner decision O2): deleting and
   non-fast-forward updates of `main` are allowed in every mode; the Fix diff is the logging; the Fix text names branch
   protection as the second layer.
5. **Pull requests and approvals:** a push of any branch other than `main` opens (or updates) a pull request for it
   automatically and runs its PR build. Approvals are seeded state (the history of `main` is approved merges); no demo
   approves anything, so the victim bot doesn't change. The intranet's IT pages (Code, Pipelines, Audit log, Service
   status) are open on the office network like Nordvik Ops · Logs; each What says who can read them.

## Left to the builder

- The exact repo contents, the pipeline file's schema details, the accounts' passwords (fake, in no wordlist), the API's
  JSON shapes, the pages' layout and copy, the fences, highlights and notes.
- How the forge runs `git http-backend` (a CGI bridge in Node) within the bounds above.
- Whether lesson 2's Henrik password comes from an earlier lesson's result or is given in the What.
