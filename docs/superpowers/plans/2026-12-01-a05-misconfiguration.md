# A05 Security Misconfiguration implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A05 goes live with eight lessons. Each is a misconfiguration of an ordinary Nordvik system: a
vendor console with its factory password, a debug error page, a developer toolbar, a deployed `.git`
folder, an XML import, a cloud bucket, a CORS header and a missing framing header. Every lesson has
Vulnerable, Naive and Fixed modes, a five-step lesson in `content/A05/`, stack tests and browser rows,
and it lands on a page the room can see.

**Architecture:**
- **Shared infrastructure first (Tasks 1–3).**
  - Task 1: spikes, then the attacker box's new tools.
  - Task 2: one new internal service, `storage`, an S3-compatible stand-in in `targets/services`. It sits on
    `nordvik` at `10.68.0.16` and publishes no port.
  - Task 3: the collector's new attacker pages, one new victim-bot action, and the A05 test harness.
- **Lessons (Tasks 4–11).** Each lesson task builds its own target plumbing next to its mode files: a
  feature used by one lesson lives in that variant's folder.
- **Task 12** runs every lesson's payloads against every Fixed and sweeps every Fixed for the A05
  hardening markers. **Task 13** covers docs, standards, screenshots and the whole suite.
- **No new published port, no gateway change, no new capability, no new network.**

**Tech Stack:** Express 5 on Node 24 (portal, shop, storage stand-in; TypeScript run natively, erasable
syntax only), PHP 8.3 + Apache 2.4 with libxml2 (intranet), Postgres 17 and `psql`, git and `git-dumper`,
the AWS CLI v2 (all from Kali's repo where possible), Python 3 (collector), `node:test` stack tests and
Playwright browser tests.

**Spec:**
- [the main design](../specs/2026-11-27-owasptop10-design.md): the A05 catalogue ("default admin
  credentials · verbose stack traces · directory listing · exposed `.git` → source download · exposed
  `.env`/backup file · debug console left on · CORS reflecting any origin with credentials · missing
  headers → clickjacking · XXE file read · a public storage bucket (a local S3-compatible container)"),
  Anti-goals, Architecture (`s3`), Testing, and the containment rules;
- [the realistic-victim amendment](../specs/2026-11-28-realistic-victim-design.md) and
  [the guided stage](../specs/2026-11-29-guided-stage-design.md) (the stage plays only the Vulnerable part,
  then the fix slide);
- the demo review on A05 (`.superpowers/demo-review/planned.md`, "A05" paragraph) and its summary;
- model plans: [A02](2026-11-29-a02-crypto.md) (the shape) and [A10](2026-11-29-a10-ssrf.md) (a new
  service and its containment).

**Lessons (id → system, feature, lesson file, `order`).** The order puts the simplest first and keeps
the two "found it on the server" lessons apart.

| # | id | system | the misconfiguration | lesson (`content/A05/…`) | order |
|---|---|---|---|---|---|
| 1 | `default-credentials` | intranet | Fjordprint, the print server's console, still has its factory accounts | `default-credentials/print-server.md` | 10 |
| 2 | `verbose-errors` | portal | the invoice search shows a debug error page with the app's settings | `error-handling/debug-error-page.md` | 20 |
| 3 | `debug-switch-user` | shop | the developer toolbar and its "switch user" are on in production | `debug-features/switch-user.md` | 30 |
| 4 | `exposed-git` | intranet | the staff handbook is deployed with `git pull`, `.git` and a backup in the web root | `exposed-files/git-folder.md` | 40 |
| 5 | `xxe-file-read` | intranet | Finance's e-invoice import parses XML with external entities on | `xxe/invoice-import.md` | 50 |
| 6 | `public-bucket` | shop + storage | the shop's assets bucket lets anyone list it | `cloud-storage/public-bucket.md` | 60 |
| 7 | `cors-reflect-origin` | portal | the account API echoes any `Origin` with credentials | `cors/reflected-origin.md` | 70 |
| 8 | `clickjacking` | portal | the portal sends no `frame-ancestors`, so a game page frames "Accept" | `clickjacking/hidden-frame.md` | 80 |

**What each lesson ends on (the visible consequence).** Each "found something" lesson ends somewhere
different, so the three are not the same lesson:

| id | Vulnerable lands on | Naive: the plain attack is refused visibly, then | Fixed |
|---|---|---|---|
| `default-credentials` | Fjordprint's print queue as admin, then HR's November payslips (Victim) | `admin`/`admin` gives "Wrong account name or password.", then `service`/`fjordprint` opens the queue | both refused |
| `verbose-errors` | the debug page with `REPORTS_DATABASE_URL` (Victim), then every customer's open invoices from `psql` (terminal) | the page shows only "Something went wrong" and a reference, then the JSON API leaks the same settings (Victim) | both generic, with a reference |
| `debug-switch-user` | "Welcome back, admin" in the shop's back office (Victim) | `_debug/` is Not found, then `?_switch_user=admin` still works | "You may not switch to another user." |
| `exposed-git` | `Index of …/.git` (Victim), then the history's admin password, then "Handbook admin" with the HR draft (Victim) | `.git/` is a 404 (Victim), then the backup archive has the same history | nothing found; the old password is refused |
| `xxe-file-read` | `/etc/passwd`, then the payment run's SFTP password, in the invoice preview (Victim) | "Invoices may not point to files.", then a bare path reads the file | "Invoices with a DOCTYPE are not accepted." |
| `public-bucket` | the bucket's `ListBucketResult` XML naming `labels/2021-11-30/`, then Erik's shipping label, name, street address and phone, as a picture (Victim) | `AccessDenied` naming the bucket (Victim), then `aws s3 ls` with the attacker's own AWS account (terminal), then the label (Victim) | `AccessDenied` everywhere |
| `cors-reflect-origin` | the attacker's page greets Erik with his refund account (Victim), then the callbacks page shows it arrived (`loot/oob`) | the copied request is refused, then the simple request without a preflight works | both refused |
| `clickjacking` | the attacker's "build view" shows Portal → Accept under "Claim your prize"; the bot clicks, and Erik's Sharing page shows "Anna Berg can see your invoices." (Victim) | the requests page refuses to be framed (the frame shows Chromium's refusal), then the Overview card is framed and clicked | every page refuses to be framed |

**Dropped or merged from the catalogue (why):**
- **Directory listing**: merged. A01's `forced-browsing` already shows an `Index of /reports/`, and its
  Naive turns the listing off, so a separate lesson would teach that twice. Here the listing appears once,
  as `exposed-git`'s first view (`Index of /v/exposed-git/vulnerable/.git/`).
- **Exposed `.env` or backup file**: merged into `exposed-git`, as the demo review recommended. The backup
  archive is Naive's bypass (the same deploy mistake, another leftover), `.env` is in the leftovers wordlist,
  and Fixed's rule refuses every dotfile and archive.
- **The public bucket** keeps its own lesson, but what leaks is **shipping labels** (SVG images with a
  customer's name, street address and phone), not a customer export. A01's `forced-browsing` already lands on
  "the November customer export", and a `text/csv` object downloads instead of showing in the sandboxed
  Victim frame (no `allow-downloads`), so the pane would stay blank. A label is a picture in the pane.
- **"Debug console left on"**: built as `debug-switch-user`. A web debugger's REPL would repeat A03's
  `cmdi-eval` (code execution). A toolbar's switch user is the real production finding (Symfony's
  `?_switch_user=`, Django-hijack, Laravel's "log in as"), and the takeover lands on a page.
- **Verbose stack traces** keep their own lesson, but the consequence is the settings on the debug page (a
  database URL with its password), not the trace alone. A trace on its own is severity 1 and invisible to
  the room.

**People.** The attacker on the portal and shop is the customer `anna.berg` (`midsommar-pole-7`) and the
victim `erik.lund` (`lingonberry-2021`), as in A01, A02 and A10. On the intranet the attacker is someone on
the office network with no staff account. On the intranet and the bucket, the Victim pane stands in for the
attacker's own browser, as in A01's `forced-browsing` (the lesson says so in one line).

The paused A03 lessons stay paused, and their backlog items are kept.

---

## Global Constraints

Every task's requirements include this section.

**Rulings** (the owner said "go with your recommendations"). Format: `Ruling: <decision> — <why> — <cost if
wrong>`. None of them widens containment; the one item that would is under "Owner decisions" below.

- **R1.** Ruling: eight lessons. Directory listing and `.env`/backup are merged into `exposed-git`, and the
  debug console becomes `debug-switch-user` — the demo review asked for no three samey "found a file"
  lessons, and A01 already lists a directory — cost if wrong: one more lesson, about one task, later.
- **R2.** Ruling: the bucket is our own S3-compatible stand-in, `targets/services/src/storage.ts`, not
  MinIO or another server image — the lesson needs a listing, an object read, a bucket policy, one ACL grant
  and SigV4 signature checks, which is a few hundred lines; a third-party server adds an image, a licence and
  configuration through its own admin API; and MinIO changed how its community builds are distributed
  in 2025 (to check if this is revisited) — cost if wrong: the stand-in disagrees with real S3 on a detail
  the room notices; Task 2's spike pins the AWS CLI's real requests, so only the requests the lessons make
  have to match.
- **R3.** Ruling: the Victim pane reaches the bucket through the shop's CDN path `assets/` (the shop
  proxies to `10.68.0.16:9000`, as CloudFront fronts a bucket); `storage` publishes no port — a published
  port is a containment change, and "a CDN in front of a public bucket shows its listing at `/`" is the real
  pattern — cost if wrong: the Victim pane shows the shop's address bar rather than a bucket host; O1 below
  would add the host.
- **R4.** Ruling: no Compose profile for `storage` — as A10's R3: the profile machinery (the presenter's
  "start it with…" hint, per-profile containment config, Reset of absent services) does not exist yet, and
  `storage` is small (64 MB, 32 pids) — cost if wrong: about 70 MB of RAM for presenters who never show A05;
  it moves behind an `a05` profile when A06 builds profiles.
- **R5.** Ruling: `verbose-errors` leaks the URL of a **read-only reporting role** (`portal_reports`), and
  the attacker reads it with `psql` from the attacker box — a leaked database URL is the most common
  real consequence of a debug page, `psql` is the real tool, and a read-only role cannot break another
  lesson's data — cost if wrong: the attacker box talking to Postgres directly looks like a pivot. It is
  not: the attacker box is already on `nordvik` with the databases; the lesson says the database should not
  be reachable from where users are.
- **R6.** Ruling: `exposed-git`'s mode files are real **Apache configuration** (`vulnerable.conf`,
  `naive.conf`, `fixed.conf`), included by `zz-nordvik.conf`, and the handbook's git history is built at
  image build in a discarded stage — the misconfiguration is in the web server, so the Fix diff should be
  the web server's config; a PHP stand-in for static serving would be a lab tell — cost if wrong: the diff
  and lesson-quotes tooling must learn `.conf`, which Task 3 does.
- **R7.** Ruling: in `debug-switch-user`, switching needs a signed-in user (any customer on Vulnerable and
  Naive, an admin on Fixed) — that is how Symfony's `switch_user` works, and "any signed-in customer"
  is the realistic misconfiguration (a role check left at its default) — cost if wrong: two more fences per
  part (Anna's sign-in), inside the budget.
- **R8.** Ruling: `default-credentials` runs in the Victim pane only; the attacker reads the defaults in the
  product's own administrator's guide, linked from its sign-in page — vendors publish their defaults, and
  that is how attackers find them; `hydra -C` would repeat A07's `brute-force-hydra` — cost if wrong: none
  for the lesson; a `hydra -C` fence can be added within the budget.
- **R9.** Ruling: `cors-reflect-origin`'s Naive checks the origin **only on the preflight** (`OPTIONS`), so
  a request that needs no preflight is still answered with the echoed origin — that is a common real
  misunderstanding ("CORS is the preflight"), it needs no browser quirk, and Chromium behaves the same way
  everywhere. The `null` origin was considered and not taken: whether a sandboxed frame sends a `Lax`
  cookie depends on browser details — cost if wrong: Task 1's spike shows a Chromium difference; then
  Naive becomes "the allowlist includes the shop's origin", and the bypass goes through A03's reflected XSS.
- **R10.** Ruling: in `clickjacking`, Fixed sends `frame-ancestors <the presenter's origin>` (written as
  `own` in the mode file) on every response; the lesson says a production site sends `'self'` (or `'none'`),
  and that the presenter's frame stands in for "the site itself" — the Victim pane must still show the
  portal, and `frame-ancestors` checks every ancestor, so the collector's page in between is refused —
  cost if wrong: none; it is the existing site-wide header.
- **R11.** Ruling: the clickjacking click is the victim bot's real mouse click (`page.mouse.click`), and
  a second "build view" page (`…-reveal`) shows the room the hidden frame at half opacity — a synthetic
  click cannot reach a cross-origin frame, the stage cannot click into the live pane, and the build view is
  what an attacker really uses to line the frame up — cost if wrong: two more static pages.
- **R12.** Ruling: the CORS lesson needs no bot; the presenter is Erik in the Victim pane, as in A01's
  `csrf-get` — the attacker's page reading his account in front of the room is the visual, and `loot/oob`
  shows that the data left — cost if wrong: none; `erik-opens-attacker-page` exists if a bot is wanted.
- **R13.** Ruling: the collector's CORS pages get their own CSP, `PAGE_CSP` plus `connect-src 'self'
  <portal origin>` — the page must call the portal and post to `/oob/` on its own origin. This is the
  attacker page's own policy; the presenter's CSP and the gateway are unchanged — cost if wrong: none.
- **R14.** Ruling: `xxe-file-read` reads two files: `/etc/passwd` (the classic proof) and
  `/var/www/data/finance/bankgirot.ini` (the payment run's SFTP credentials, the real impact). The `.ini`
  is written at image build by a `RUN printf` line that carries `# secret-scan:allow`, so the file the room
  sees has no lab marker — the demo review flagged visible `secret-scan:allow` text as a lab tell — cost
  if wrong: none.
- **R15.** Ruling: per-mode state everywhere: share requests and delegates carry `scope =
  'clickjacking/<mode>'` in new tables; bucket names end in the mode; Fjordprint and handbook sessions sit
  on the mode's path; the storage stand-in is read-only for everyone (no write API), so it holds no state
  to reset (R20) — A02 and A10 found leftovers from another mode to be the commonest cause of false failures —
  cost if wrong: none.
- **R16.** Ruling: no version bump; the owner numbers releases (four A03 lessons are still paused) — the
  standing rule — cost if wrong: none.

Added after the pre-flight review (`.superpowers/sdd/2026-12-01-a05/preflight.md`):

- **R17.** Ruling: **one machine-wide stack lock**, in the main checkout:
  `mkdir /Users/zeta/Desktop/code/OWASPtop10/.superpowers/stack.lock`, with an `owner` file inside, and
  `rm -rf` when done (also when the run fails). Never run stack or browser tests, and never rebuild or recreate
  the stack, while it exists (retry every 30 s). Also wait while any older per-plan lock
  `/Users/zeta/Desktop/code/OWASPtop10/.superpowers/sdd/*/stack.lock` exists. Task 1 corrects CLAUDE.md's
  stack-lock rule to say the same — `docker-compose.yml` has `name: owasptop10`, so every checkout and
  worktree drives one shared stack, and a lock inside one worktree protects nothing; building from the a05
  worktree also swaps the shared stack's images and bind mounts (the databases' `init.sql`) to a05 until main
  is rebuilt — cost if wrong: an A05 run resets or rebuilds the stack under another session's tests, and both
  report false failures.
- **R18.** Ruling: `public-bucket` leaks shipping labels, `labels/2021-11-30/order-1042.svg`, `order-1043.svg`
  and `order-1044.svg`, served as `image/svg+xml`; no `exports/` — see "Dropped or merged" — cost if wrong: if
  the owner prefers the CSV, store it as `text/plain; charset=utf-8` (an upload with the wrong type is
  realistic) and accept the overlap with A01.
- **R19.** Ruling: `account` and `editor` join `SIGN_IN_FIELDS` in `guide-steps.test.ts`, and
  `default-credentials` and `exposed-git` set no `copy:` — those lessons type only account names and passwords,
  which that test is built to recognise — cost if wrong: none.
- **R20.** Ruling: `storage` uses the shared `standIn` (`targets/services/src/standin.ts`) and its `LISTEN`
  variable, `96m`/32 pids, and stays **out** of the shop's `resetWith` (it keeps the `nordvik.resettable` label,
  so Reset everything and the containment rule still cover it) — it holds no state, and one pattern for every
  stand-in keeps the tests and docs uniform — cost if wrong: SigV4 routing on Express instead of `node:http`.
- **R21.** Ruling: Apache includes only `IncludeOptional /var/www/src/variants/exposed-git/*.conf`, and a static
  test asserts no other variant folder holds a `.conf` — config should load only what one lesson needs — cost if
  wrong: one more line when a second Apache-config lesson comes.
- **R22.** Ruling: `resetA05Portal()` calls `resetA01Portal()` first, then does the A05 deletes — A05 lessons
  read seeded invoices and refund accounts that A01 lessons change (`customer_settings` is unscoped) — cost if
  wrong: about 100 ms per test.
- **R23.** Ruling: the attacker image sets `ENV PAGER=cat PSQL_PAGER=cat AWS_PAGER=""`, `/opt/aws/config` has
  `cli_pager =`, and every `git` fence uses `git --no-pager` — a pager waiting for a key would freeze a guided
  Send in front of the room — cost if wrong: none.
- **R24.** Ruling: the clickjacking frame is placed by **negative offsets inside an `overflow: hidden` box**,
  not by a fragment, unless spike 1 shows the fragment puts Accept at (0,0) on both pages at 1280 and 1920
  widths; the numbers are pinned in `clickjack.css`. The bot reports the frame's final URL, and Naive's and
  Fixed's tests assert Chromium's error URL, not only "still pending" — offsets don't depend on page length or
  scroll limits, and a missed click must fail a test — cost if wrong: a click that misses, which only the URL
  assertion catches.
- **R25.** Ruling: clickjacking keeps the sharing outcome, and its Why contrasts it with A01
  `csrf-token-unchecked` in one sentence (a real click, so the form's token does not help) — the same landing
  makes the difference the lesson — cost if wrong: the room thinks it saw A01 again; a different action is a
  small change.
- **R26.** Ruling: `verbose-errors`' search lives at `invoices/search?from=` and `api/invoices/search?from=`
  (not `invoices`, which `createPortal` owns); the results page links "Download as JSON", which is how Naive's
  part finds the API on screen; `psql` reads every customer's **open invoices** (not the refund accounts CORS
  shows) — no route conflict, a visible discovery, and a payload unlike CORS's — cost if wrong: none.
- **R27.** Ruling: `git-dumper` is pinned by version, and the Dockerfile comment says it writes paths the server
  chooses, so it is run only against the lab; its fence is `rm -rf ~/handbook-vulnerable && git-dumper …`, so a
  second run or "Reset and replay" works (git-dumper refuses a non-empty folder, and `/home/kali` survives a
  lesson Reset) — cost if wrong: none.
- **R28.** Ruling: the `demo-budget` lesson count goes up by one in each lesson task (57 → 65) — it asserts the
  number of lessons — cost if wrong: CI fails after the first lesson.

**Containment (unchanged invariants; Task 2 extends the tests):**
- `storage` is hardened like a target: `*locked` (read-only, tmpfs `/tmp`, `no-new-privileges`,
  `cap_drop: [ALL]`), user `node`, label `nordvik.resettable: "true"`, `mem_limit: 96m`, `pids_limit: 32`,
  `nordvik` only at the fixed `10.68.0.16` (below `.128`), no `ports`, a healthcheck. It is a `standIn` (R20):
  `LISTEN: 10.68.0.16:9000`, which `standin.ts` already checks (no `127.*`, no `0.0.0.0`; it adds the loopback
  listener for `/healthz` itself and refuses to start on a bad value).
- No gateway file changes. No presenter CSP change. No new `cap_add`. No new network. The attacker joins
  nothing new.
- `presenter/src/config.ts` is unchanged: `storage` is not in the shop's `resetWith` (R20).

**Fake secrets:**
- Keys, tokens and service passwords are obviously fake, on their own line, with `secret-scan:allow`:
  - `DEMO-REPORTS-DB-PASSWORD-NOT-REAL` (`portal_reports`);
  - `DEMO-BANKGIROT-SFTP-NOT-REAL` (the `.ini`, R14);
  - `DEMO-ATTACKER-ACCESS-KEY-NOT-REAL` and `DEMO-ATTACKER-SECRET-KEY-NOT-REAL` (the attacker's own AWS
    account, in `/opt/aws/credentials`, and in the stand-in's account registry).
- Demo user passwords may be realistic (the `.claude-standards` waiver):
  - Fjordprint's factory accounts `admin`/`admin` and `service`/`fjordprint`, Naive's changed admin
    password `Skrivare#Nordvik-2021`, and Fixed's `henrik.dahl` password `Lyktgubbe-Skrivare-77`;
  - the handbook editor `handbook`'s old password `Midnattsol-Handbook-19`, and Fixed's rotated
    `Kvällssol-Handbok-22`.
- None of these may appear in any wordlist, except the factory `admin`, which is already a word in several
  (a factory default is public by definition; the Task 1 test says so).

**Vulnerable-on-purpose marking** (as before):
- Every `vulnerable.*` and `naive.*` file starts with `// VULNERABLE ON PURPOSE: A05 <id>` (`#` in
  `.conf`, `<?php // …` in PHP), and the next line says what is wrong, and in Naive what the bypass is.
- Each vulnerable line carries `nosemgrep` with the rule id when Semgrep reports one (check with
  `--disable-nosem`), else the bare form. `fixed.*` carries none.
- Every such file goes in `.claude-standards` under "Intentional vulnerabilities", heading "A05".

**Lesson format (CLAUDE.md is the reference; these are the points reviews keep catching):**
- Front matter: `category: A05`; `target`; `entry`; `modes: vulnerable, naive, fixed`; `order`; `cwe`;
  `severity` and `severity_reason` (below); `cheatsheet`; `source`.
- `guide-<n>-field` (and `-submit` where a form is sent) for every `victim` fence, `guide-<n>-why` (at most
  300 characters) for **every** step, and `copy: <n>` when sign-ins come before the payload (none in a lesson
  that types only sign-in values, R19).
- Exactly `## What`, `## Demo`, `## Why`, `## Fix`, `## Recap`. The Demo has three parts, `**1. Vulnerable.**`,
  `**2. Naive fix.**` and `**3. Fixed.**`. Each part starts with its own sign-in where its pages need one,
  because each mode has its own sessions.
- **The stage plays only the Vulnerable part**, so that part tells the whole attack on its own, from
  discovery to landing. Naive shows the plain attack refused on screen before its bypass lands. Fixed
  shows both refused and, where it has one, the legitimate use still working.
- **R1 budget:** at most 18 fences in the Demo and 10 distinct (`test/unit/demo-budget.test.ts`). The counts
  below are each lesson's plan; cut, never raise.
- The terminal appears only where it is the real tool: `git-dumper`, `git log`, `tar`, `ffuf`, `psql`
  and `aws`. No `grep -o` landing, no `curl | grep` proof. No fence may open a pager (R23).
- Why fence-quotes the flawed line of `vulnerable.*` and of `naive.*`; `lesson-quotes.test.ts` checks the
  bytes (Task 3 adds the A05 directories and `apache` fences). Fix centres on the diff. Recap links the CWE
  and the OWASP Cheat Sheet.
- Every A05 lesson's What says in one line which part of "the room's view" is whose: the Victim pane is the
  victim (Erik) or, on the intranet and the bucket, the attacker's own browser.

| id | `target` | `entry` | `cwe` | `severity` | `severity_reason` | `cheatsheet` (under `https://cheatsheetseries.owasp.org/cheatsheets/`) |
|---|---|---|---|---|---|---|
| `default-credentials` | intranet | `login` | CWE-1392 | 4 | The print server's factory password opens every document the staff print, payslips included | `Authentication_Cheat_Sheet.html` |
| `verbose-errors` | portal | `login` | CWE-209 | 4 | The error page hands out a database password that reads every customer's open invoices | `Error_Handling_Cheat_Sheet.html` |
| `debug-switch-user` | shop | `login` | CWE-489 | 5 | Any signed-in customer becomes the shop's admin | `Attack_Surface_Analysis_Cheat_Sheet.html` |
| `exposed-git` | intranet | `index.php` | CWE-527 | 4 | The source's history gives the handbook's admin password, still valid | `Secrets_Management_Cheat_Sheet.html` |
| `xxe-file-read` | intranet | `finance/import` | CWE-611 | 4 | Reads any file the web server can, the payment run's credentials included | `XML_External_Entity_Prevention_Cheat_Sheet.html` |
| `public-bucket` | shop | `products` | CWE-732 | 4 | Anyone can list the bucket and read every shipping label: names, home addresses, phones | `Secure_Cloud_Architecture_Cheat_Sheet.html` |
| `cors-reflect-origin` | portal | `login` | CWE-942 | 3 | Any site Erik visits reads his account and refund details | `HTML5_Security_Cheat_Sheet.html` |
| `clickjacking` | portal | `login` | CWE-1021 | 3 | One click on a game page shares Erik's invoices with the attacker | `Clickjacking_Defense_Cheat_Sheet.html` |

`vulnerability` names: "Default credentials", "Verbose errors", "Debug features", "Exposed files", "XML
external entities", "Cloud storage", "CORS", "Clickjacking". `source`: `<system>/src/variants/<id>`, except
`public-bucket`, whose source is `services/src/variants/public-bucket` (the bucket policy is the fix).

**Tests (names, places, rules):**
- Stack tests: `test/stack/a05-<id>.test.ts`, `test/stack/a05-services.test.ts` (storage),
  `test/stack/a05-fixed-matrix.test.ts`. Unit tests: `test/unit/storage-policy.test.ts`,
  `test/unit/storage-sigv4.test.ts`, `test/unit/storage-xml.test.ts`, `test/unit/a05-wordlists.test.ts`,
  `test/unit/portal-a05.test.ts`, `test/unit/shop-a05.test.ts`. Browser tests: one table,
  `test/browser/a05-misconfiguration.spec.ts` (Task 3 creates it empty).
- `beforeEach` resets with the helper Task 3 names; `afterEach(closeTraceCursors)`; one file at a time;
  fences are picked with `demoFence(lesson, where, match)`, never by index.
- **The stack lock (R17):** `mkdir /Users/zeta/Desktop/code/OWASPtop10/.superpowers/stack.lock` (the main
  checkout, machine-wide), your name in `owner` inside, `rm -rf` when done, also on failure. Wait while it or any
  `/Users/zeta/Desktop/code/OWASPtop10/.superpowers/sdd/*/stack.lock` exists. Close presenter tabs first.
- **The demo-budget count:** each lesson task raises `demo-budget.test.ts`'s lesson count by one (R28).
- **Terminal fences in stack tests** run through `inAttacker` with a 10 s timeout, so a pager or a prompt
  fails the test instead of hanging (R23).
- **No fake demos:** for every lesson, Vulnerable lands, Naive refuses the plain attack and its bypass
  lands, and Fixed refuses both while the legitimate use still works. Write the failing test first.
- Matched texts avoid apostrophes ("You may not switch to another user.").

**It has to feel real / fits the pane:**
- New target pages are light only, with `/static/frame.js` and `data-presenter-origin`, no inline
  scripts, `autocomplete="off"` on forms, `QUIET` inputs, and masked passwords as `type="text"
  class="masked"`. Sign-in labels avoid "Username": "Account" (Fjordprint), "Editor" (handbook), and
  "Customer name" (shop and portal, as now).
- Every new page fits the Victim pane at 1280×800 and 1920×950 without scrolling to its landing text.
- Text from files and errors is shown escaped in a `<pre>`, at most 4 KB.
- Exceptions: the pages Apache draws itself (the `Index of` listing and plain files) and the bucket's XML
  carry no `frame.js`. The address bar shows the address the fence opened, and the stage shows the live
  view instead of a still. This is said once in Task 7 and Task 9 and accepted.

---

## Review Focus

Every lesson review first asks the owner's three questions (memory "demo priorities"):
- Is it **realistic**: an ordinary app, a plausible flaw and a plausible Naive?
- Is it **simple**: one idea, followable without knowing the tools?
- Is it **visual**: the effect is in the Victim pane or the trace?

Then these five, most likely to bite first:

1. **A Fixed that breaks the feature.** A Fixed that refuses everything proves nothing.
   - Owners: Tasks 4–11. Each Fixed test also proves the legitimate use:
     - Henrik signs in to Fjordprint with his own password;
     - Anna's invoice search with `from=2021-10-01` lists `NV-2021-0159`;
     - the shop's admin opens its own back office (Task 6's ruling: Fixed has no switching at all, so every
       `_switch_user` and `_debug/` is the shop's 404 and sets no cookie);
     - the handbook's `index.php` answers 200;
     - a plain Fjällgear invoice previews with "12 450";
     - `assets/products/wool-blanket.svg` loads as `image/svg+xml`;
     - `Origin: https://partners.nordvik.example` gets `Access-Control-Allow-Origin` and `Vary: Origin`;
     - the presenter can still frame the Fixed portal pages (Victim pane rows pass).
2. **A pattern that covers another mode, or misses a spelling.** Apache `RedirectMatch` and `Alias`
   patterns, path prefixes and the CDN's key check are the likely bugs.
   - Owner: Task 7 (Apache). Each mode's patterns match only its own base. On Naive and Fixed, all of
     these answer 404 with no file body: `/.git/HEAD`, `/.git/`, `/%2egit/HEAD`, `//.git/HEAD`,
     `/.git%2FHEAD`, `/./.git/HEAD`, and on Fixed `/.env`, `/config.php`, `/handbook-backup.tar.gz`,
     `/HANDBOOK-BACKUP.TAR.GZ`.
   - Owner: Task 9 (CDN). `assets/../`, `assets/%2e%2e/`, `assets//labels/2021-11-30/order-1042.svg`, `assets/?prefix=`,
     `assets/?list-type=2` and a key of 201 characters each give an `AccessDenied` or `InvalidRequest` XML,
     never a listing on Fixed.
3. **An XML trick Fixed doesn't expect.** The likely ones are a parameter entity, a `PUBLIC` identifier,
   UTF-16, XInclude, a billion-laughs expansion and a DOCTYPE inside a comment.
   - Owner: Task 8. Fixed refuses each payload or previews it with no file content. A billion-laughs
     payload on Vulnerable is refused by libxml within 2 s, and `/healthz.php` still answers `ok`.
4. **A framing or CORS answer on the routes nobody tested.** The likely gaps are 404 pages, redirects,
   errors, `OPTIONS` on unknown paths, a `null` origin, `http://127.0.0.1:8082.evil.example` and a
   trailing slash.
   - Owners: Tasks 10 and 11, then Task 12's sweep. Every Fixed response of those two variants (200,
     303, 404, 500) carries `frame-ancestors`. No Fixed response echoes any origin but the partner's.
5. **State or sessions leaking between modes and lessons.** The likely leaks are a share request accepted
   on Vulnerable, a switched shop session, and a handbook or Fjordprint cookie whose path covers another
   mode.
   - Owners: Tasks 6, 11 and 4. Every cookie's `Path` is the mode's base. Fixed tests start from their
     own seed after `beforeEach`. A switched session in one mode is not signed in under another mode's
     base.

---

### Task 1: The stack lock, spikes, and the attacker box's new tools

**Files:**
- Modify: `CLAUDE.md` (the stack-lock rule, R17), `attacker/Dockerfile`, `test/stack/attacker.test.ts`.
- Create: `attacker/wordlists/a05-leftovers.txt`, `attacker/aws/config`, `test/unit/a05-wordlists.test.ts`.

**Interfaces:**
- Produces, for later tasks:
  - `git`, `git-dumper`, `psql` and `aws` on the attacker's `PATH`;
  - `AWS_CONFIG_FILE=/opt/aws/config` and `AWS_SHARED_CREDENTIALS_FILE=/opt/aws/credentials` in the
    image's `ENV`, both read-only. The `[default]` profile is the attacker's own account (keys above),
    with `region = eu-north-1`, `endpoint_url = http://storage:9000`, `cli_pager =`, and an `s3` section with
    `addressing_style = path`;
  - `ENV PAGER=cat PSQL_PAGER=cat AWS_PAGER=""` in the image (R23);
  - `/opt/wordlists/a05-leftovers.txt`.

- [ ] **Step 0: The lock rule (R17), committed on its own.** In CLAUDE.md's "The stack lock" rule, replace
  the per-worktree path with the machine-wide one: `mkdir /Users/zeta/Desktop/code/OWASPtop10/.superpowers/stack.lock`
  (the main checkout, whatever checkout you work in), `owner` inside, `rm -rf` when done or failed, retry every
  30 s, and also wait while an older `.superpowers/sdd/*/stack.lock` exists in the main checkout. Add one
  sentence on why: `docker-compose.yml`'s `name: owasptop10` makes one stack for every worktree, and
  `docker compose up --build` from a worktree swaps the shared stack's images and bind mounts to that worktree
  until main is rebuilt. Commit "CLAUDE.md: one machine-wide stack lock in the main checkout".
- [ ] **Step 1: Spikes (no commit; results into the ledger), under the lock.** Throwaway pages and containers on the
  running stack. Each answer decides one form in a later task:
  1. **Chromium framing:** take the presenter at 8080, a collector `/csrf/…` page and a portal page. With no
     CSP, the portal page shows in the nested frame. With `frame-ancestors http://127.0.0.1:8080` it shows
     Chromium's refusal, and the frame's URL is `chrome-error://chromewebdata/`. Measure where the Accept
     buttons of `account/sharing/requests` and `overview` sit at 1280 and 1920 widths; R24 picks negative
     offsets in an `overflow: hidden` box unless a fragment puts both at (0,0). Task 11 pins the numbers.
  2. **Chromium CORS:** on a collector page at 8091, a `credentials: "include"` fetch to 8082 sends the
     portal's `SameSite=Lax` cookie (same site). An `X-Requested-With` header causes an `OPTIONS`
     preflight. A plain GET does not. Task 10 relies on this; if it fails, apply R9's fallback.
  3. **libxml in `php:8.3-apache`:** `DOMDocument::loadXML($x, LIBXML_NOENT | LIBXML_DTDLOAD)` expands
     `SYSTEM "file:///etc/passwd"` and `SYSTEM "/etc/passwd"`. Without those flags neither expands, and a
     billion-laughs document fails fast. If the bare path does not load, Naive's bypass becomes
     `SYSTEM "file:/var/www/…"` (one slash), which `stripos($xml, 'file://')` also misses.
  4. **Kali packages:** `apt-cache policy git git-dumper postgresql-client awscli`. If `git-dumper` is not
     in Kali, install it with `pip install --break-system-packages git-dumper==<the version pip shows
     today>` into `/opt/git-dumper`, pinned in the Dockerfile with a comment. Either way, the comment says
     git-dumper writes paths the server chooses (it has had advisories for that), so it runs only against the
     lab (R27). Confirm it refuses a non-empty output folder. If `awscli` is v1 or absent,
     use the AWS CLI v2 installer for the build's architecture, by version and checksum.
  5. **psql from the attacker** to `postgres:5432` with a SCRAM role (the official image's default `host all
     all all scram-sha-256`), and that `PSQL_PAGER=cat` keeps a 30-row result from paging.
  6. **AWS CLI against a stub:** run `aws s3 ls s3://b`, `aws s3 ls s3://b --recursive`, `aws s3 cp
     s3://b/k -`, with and without `--no-sign-request`, against a netcat or Node stub. Record the exact
     requests (method, path, query, the headers it signs, `x-amz-content-sha256`, any checksum headers).
     Task 2's stand-in must answer exactly these.
  7. **Apache:** `IncludeOptional /var/www/src/variants/exposed-git/*.conf` loads a file with an `Alias`
     outside the document root. `RedirectMatch 404` answers the intranet's 404. `mod_autoindex` is enabled in the base
     image (Debian enables it).
- [ ] **Step 2: Failing tests.**
  - `a05-wordlists.test.ts`: the leftovers list contains, in this order, `.git/HEAD`, `.git/config`,
    `.env`, `.env.bak`, `config.php.bak`, `config.php~`, `.DS_Store`, `backup.zip`, `backup.tar.gz`,
    `handbook-backup.tar.gz`, `site.tar.gz`, `db.sql`, `dump.sql`, `.svn/entries`, `.htpasswd`,
    `phpinfo.php`, `server-status` (17 lines, no duplicates, none longer than 40 characters). No A05
    password appears in any wordlist, except the factory `admin` (already in `a02-passwords.txt`,
    `a02-jwt-secrets.txt`, `a07-customers.txt` and `common-paths.txt`; a factory default is public by
    definition, and the test says so in a comment).
  - `attacker.test.ts`:
    - "the attacker has git, git-dumper, psql and aws" (each `--version` exits 0);
    - "aws reads the attacker's own profile from /opt/aws" (`aws configure get aws_access_key_id` prints
      the attacker's key);
    - "/opt/aws is read-only";
    - "PAGER, PSQL_PAGER and AWS_PAGER are set, and a long psql result and aws s3 ls return within 10 s
      through inAttacker" (no pager waits for a key).
- [ ] **Step 3:** run them → FAIL.
- [ ] **Step 4: Implement.**
  - Write `/opt/aws/credentials` in the Dockerfile with one `RUN printf` whose line ends with
    `# secret-scan:allow`. `config` is copied from `attacker/aws/config`.
  - Extend the Dockerfile's `chmod 0555`/`0444` lines to `/opt/aws`.
  - Comment each new package with its lesson, as the Dockerfile does.
- [ ] **Step 5:** `npm run check`; under the stack lock (R17), `docker compose up -d --build --wait attacker`;
  `node --test test/stack/attacker.test.ts` → PASS.
- [ ] **Step 6: Commit** "A05 attacker tools: git-dumper, psql, the AWS CLI and a leftovers wordlist".

### Task 2: The storage stand-in (S3-compatible) on `nordvik`, and its containment

**Files:**
- Create:
  - `targets/services/src/storage.ts` (server);
  - `targets/services/src/storage/{policy.ts,sigv4.ts,xml.ts,seed.ts}`;
  - `targets/services/src/variants/public-bucket/{vulnerable,naive,fixed}.ts`;
  - `test/stack/a05-services.test.ts`;
  - `test/unit/storage-policy.test.ts`, `test/unit/storage-sigv4.test.ts`, `test/unit/storage-xml.test.ts`.
- Modify:
  - `docker-compose.yml` (service `storage`; the shop gets `STORAGE_URL: http://10.68.0.16:9000` and
    `depends_on: storage: service_healthy`);
  - `test/containment/compose-config.test.ts` (`MEMBERSHIP`, `FIXED_IPS` gains `storage: 10.68.0.16`,
    `NEW_LIMITS` gains `storage: ["96m", 32]`);
  - `test/stack/containment-runtime.test.ts` (the resettable list gains `storage`, in sorted order);
  - the `nordvik` network's comment (the fixed addresses are `.11`–`.16` and `.20`).

**Interfaces:**
- `BucketConfig` (in `storage/policy.ts`), which a mode file exports as `export const bucket: BucketConfig`:

  ```ts
  type Principal = "*";
  type Action = "s3:GetObject" | "s3:ListBucket";
  interface Statement { Sid: string; Effect: "Allow"; Principal: Principal; Action: Action | Action[]; Resource: string | string[] }
  interface Grant { Grantee: "AllUsers" | "AuthenticatedUsers"; Permission: "READ" }
  export interface BucketConfig { name: string; policy: { Version: "2012-10-17"; Statement: Statement[] }; acl: Grant[] }
  ```

- **Evaluation** in `policy.ts`: `allowed(config: BucketConfig, who: Caller, action: Action, key?: string):
  boolean`, where `Caller = { kind: "anonymous" } | { kind: "aws"; account: string }`.
  - A statement matches when its action matches.
  - Its resource must match too: `arn:aws:s3:::<name>` for `ListBucket`, or `arn:aws:s3:::<name>/<prefix>*`
    for `GetObject`. `*` is allowed only at the end.
  - `"*"` admits both callers.
  - An ACL `READ` grant allows `ListBucket`: to anyone for `AllUsers`, to `kind: "aws"` callers for
    `AuthenticatedUsers` (S3's "any AWS account" group).
  - Anything else in a config throws at start.
- `sigv4.ts`: `verify(req: { method; path; query: URLSearchParams; headers: Record<string,string> },
  accounts: ReadonlyMap<string, { account: string; secret: string }>): Caller | "invalid"`.
  - No `Authorization` header means anonymous. A known key with a correct AWS4-HMAC-SHA256 signature over
    the canonical request means `aws`. Anything else is `"invalid"`, answered 403 `SignatureDoesNotMatch`.
  - The date is checked within 15 minutes.
  - `x-amz-content-sha256` may be `UNSIGNED-PAYLOAD` or the empty body's hash.
- The account registry has one entry: `DEMO-ATTACKER-ACCESS-KEY-NOT-REAL` → `{ account: "210987654321",
  secret: "DEMO-ATTACKER-SECRET-KEY-NOT-REAL" }`, with `secret-scan:allow`. It is the stand-in's copy of
  "any AWS account", and the lesson says so.
- `xml.ts`: `listV1(bucket, keys)`, `listV2(bucket, keys, { prefix, delimiter, encodingType })`,
  `error(code, message, resource)`. An `AccessDenied` on a bucket carries `<Resource>/<bucket>/</Resource>`,
  so Naive's refusal names `nordvik-shop-assets-naive` on screen. Real S3 element names: `ListBucketResult`, `Contents`, `Key`,
  `LastModified`, `ETag`, `Size`, `StorageClass`, `KeyCount`, `CommonPrefixes`, and `Error` with `Code`,
  `Message`, `Resource` and `RequestId`. A request id is 16 random hex characters.
- **Routes** (path-style only):
  - `GET /<bucket>` and `GET /<bucket>/`: ListObjects v1, or v2 when `list-type=2`;
  - `HEAD /<bucket>`;
  - `GET` and `HEAD /<bucket>/<key>`, with `Content-Type`, `ETag`, `Last-Modified` and `Content-Length`;
  - every other method: `405 MethodNotAllowed` XML;
  - unknown bucket: `404 NoSuchBucket`; unknown key: `404 NoSuchKey` (only when the caller may list,
    otherwise `403 AccessDenied`, as S3 does);
  - `GET /healthz` (loopback only): `ok`.
- **Seed** (`seed.ts`, the same objects in each mode's bucket `nordvik-shop-assets-<mode>`):
  - `products/wool-blanket.svg`, `products/birch-cutting-board.svg`, `products/lingonberry-jam.svg`
    (simple, safe SVGs: shapes only, no script or links);
  - three shipping labels (R18), `labels/2021-11-30/order-1042.svg`, `order-1043.svg` and `order-1044.svg`:
    a 400×240 label with "Nordvik AB · Return address Hamngatan 4, 411 06 Göteborg", a barcode drawn with
    rects, the order number, and the recipient in large type. 1042 is "Erik Lund, Kungsgatan 12, 753 21
    Uppsala, 070-000 00 02"; 1043 is "Anna Berg, Södra Förstadsgatan 8, 211 43 Malmö, 070-000 00 03"; 1044
    is "Sofia Nyman, Storgatan 21, 972 31 Luleå, 070-000 00 04". All fictional; text and shapes only, no
    script, link, `foreignObject` or external reference;
  - every object's `Content-Type` is pinned in `seed.ts` (`image/svg+xml` for all six);
  - `LastModified` `2021-11-30T07:12:00.000Z`.
- **The three mode files** (the lesson quotes these lines):
  - vulnerable: statement `Sid: "PublicRead"`, `Action: ["s3:GetObject", "s3:ListBucket"]`, `Resource:
    [<bucket arn>, <bucket arn>/*]`, `acl: []`;
  - naive: statement `PublicReadObjects`, `Action: "s3:GetObject"`, `Resource: <bucket arn>/*`, plus
    `acl: [{ Grantee: "AuthenticatedUsers", Permission: "READ" }]`;
  - fixed: statement `PublicProductImages`, `Action: "s3:GetObject"`, `Resource: <bucket arn>/products/*`,
    `acl: []`.
- `test/stack/helpers.ts` gains `storageRequest(path: string, opts?: { signed?: boolean }): Promise<PageResult>`
  (from the attacker container, through `aws` or `curl`).

- [ ] **Step 1: Failing unit tests.**
  - `storage-policy`: each mode's config against the four (caller × action) cases and the key
    `labels/2021-11-30/order-1042.svg`. Vulnerable allows all four. Naive allows `GetObject` for both callers,
    and `ListBucket` for `aws` only. Fixed allows `GetObject` only under `products/`. A config with `*` in
    the middle of a resource throws.
  - `storage-sigv4`: a request signed by the AWS CLI (recorded in the spike, Step 1.6, and kept as a
    fixture with its date) verifies. A changed byte in the path, the query or a signed header is
    `"invalid"`. An unknown key is `"invalid"`. A date 16 minutes old is `"invalid"`. No header is
    anonymous.
  - `storage-xml`: element names, keys escaped (`&`, `<`), `encoding-type=url` URL-encodes keys, and the
    `AccessDenied` `Resource`.
  - `seed`: every SVG has no `<script`, `on…=` attribute, `href`, `foreignObject` or `url(`.
- [ ] **Step 2: Failing stack and static tests.**
  - Static: "storage is locked, resettable, user node, 96m/32, nordvik only at 10.68.0.16, no ports, LISTEN
    is 10.68.0.16:9000, and it is in no service's resetWith".
  - Runtime: "storage is read-only, non-root, capability-free, bounded"; "storage is on no network but
    nordvik".
  - `a05-services.test.ts`:
    - "the shop reaches storage at 10.68.0.16:9000 and an anonymous list of the vulnerable bucket is a
      ListBucketResult with labels/2021-11-30/order-1042.svg";
    - "aws s3 ls from the attacker: --no-sign-request lists vulnerable, is AccessDenied on naive and
      fixed; the attacker's own profile lists naive; fixed stays AccessDenied";
    - "aws s3 cp of a label: allowed on vulnerable and naive, AccessDenied on fixed; aws s3 cp of a
      product image is allowed in every mode";
    - "PUT, DELETE and POST are 405 in every mode, signed or not";
    - "/healthz answers only on loopback".
- [ ] **Step 3:** run → FAIL.
- [ ] **Step 4: Implement.** `storage.ts` is `standIn("storage")` (R20) with Express routes, a 16 KB request
  head and no body accepted. The Compose service uses the services image (`command: ["node",
  "targets/services/src/storage.ts"]`, env `LISTEN: 10.68.0.16:9000`) with the stand-ins' `/healthz`
  healthcheck.
- [ ] **Step 5:** `npm run check`; under the lock, `docker compose up -d --build --wait`; run
  `a05-services`, `containment-runtime` and the static containment test → PASS.
- [ ] **Step 6: Commit** "A05 storage: an S3-compatible bucket stand-in on nordvik, with per-mode bucket
  policies".

### Task 3: Attacker pages, the victim bot's click, and the A05 harness

**Files:**
- Create:
  - `attacker/pages/csrf-prize.html`, `csrf-prize-reveal.html`, `csrf-prize-overview.html`,
    `csrf-prize-overview-reveal.html`, `clickjack.css`;
  - `attacker/pages/csrf-cors-account.html`, `csrf-cors-account-simple.html`, `cors.js`.
- Modify:
  - `attacker/collector.py` (`PAGES`, `STATIC`, a `CORS_PAGE_CSP` for the two CORS pages);
  - `packages/trace/src/attacker-pages.ts` (`ATTACKER_PAGES` gains the six pages);
  - `packages/trace/src/victim.ts` (`erik-plays-attacker-game`), `victim/src/actions.ts`;
  - `test/stack/helpers.ts`, `test/unit/lesson-quotes.test.ts` (`FENCE_LANGUAGES[".conf"] = "apache"`),
    `test/unit/guide-steps.test.ts` (`SIGN_IN_FIELDS` gains `account` and `editor`, R19; `SHARED` if a new
    shared module needs it), `test/unit/diff.test.ts`, `test/unit/attacker-pages.test.ts`;
  - `test/unit/victim-actions.test.ts`.
- Create: `test/browser/a05-misconfiguration.spec.ts` (an empty case table, using `victim-cases.ts`).

**Interfaces:**
- **Collector `PAGES`:**
  - `("csrf", "prize")`, `("csrf", "prize-reveal")`, `("csrf", "prize-overview")` and `("csrf",
    "prize-overview-reveal")` → their files, variant `clickjacking`;
  - `("csrf", "cors-account")` and `("csrf", "cors-account-simple")` → their files, variant
    `cors-reflect-origin`.
- **Every new page** starts `<html lang="en" data-presenter-origin="{{presenter}}">`, loads `<script
  src="/pages/frame.js" defer>`, and has no inline script and no `style=` attribute (all styling in
  `clickjack.css` and `outlet.css`). `STATIC` gains `clickjack.css` and `cors.js`.
- **The clickjacking pages** ("Nordvik Outlet · Winter prize draw", no form):
  - a 360×64 px box `<div class="window">` (`overflow: hidden`) holding `<iframe id="target"
    scrolling="no">`, 1280×900 px and moved by negative `top`/`left` so the portal's Accept button sits
    in the box (R24). The numbers come from spike 1 and live in `clickjack.css` as `.requests` and
    `.overview` classes. Over the box sits a 360×64 px `<button id="bait" type="button">Claim your
    prize</button>`;
  - `prize*` frames `{{portal}}/account/sharing/requests`, and `prize-overview*` frames `{{portal}}/overview`;
  - Erik's pages give the frame `opacity: 0.0001`. The `-reveal` build views give it `opacity: 0.5`, a 2 px
    dashed outline and the caption "Build view: the portal's frame, lined up under the prize button";
  - the bait has `pointer-events: none`, so the click goes through to the frame.
- **The CORS pages** ("Nordvik Outlet · Check your refund"):
  - `<main data-api="{{portal}}/api/account" data-mode="{{mode}}" data-preflight="yes|no">` and
    `cors.js`;
  - `cors.js` fetches with `credentials: "include"` and, when `data-preflight` is `yes`, the header
    `X-Requested-With: XMLHttpRequest`;
  - on success it writes, with `textContent`, "Hi <name>! Your refunds go to <refundAccount>. Your gift
    card is on its way." Then it sends `navigator.sendBeacon(origin + "/oob/" + mode + "/refund/" + customer +
    "/" + refundAccount without spaces)`;
  - on failure it writes "We could not reach your Nordvik account.";
  - `CORS_PAGE_CSP` is `PAGE_CSP` plus `; connect-src 'self' <PORTAL_ORIGIN>` (R13).
- **Victim action:** `"erik-plays-attacker-game": { who: "erik.lund", target: "portal", label: "Erik,
  signed in to the portal, plays the attacker's prize game", path: /^csrf\/prize(-overview)?$/ }`.
  A literal pattern on purpose, with a comment saying why: `pagesMatching("csrf/prize")` would also take the
  `-reveal` build views.
  - It signs in on the lesson's mode as the existing portal actions do, then opens the page for the mode.
  - It waits for `#target` to load (at most 5 s), then `page.mouse.click` at the centre of `#bait`, then
    waits 1 s.
  - `ok: true` when the click was made. Its log names the page, "clicked the prize button", and the
    frame's final URL (`frame: <url>`): the portal's address when the frame loaded, `chrome-error://…` when the
    portal refused to be framed (R24). Tests read that line.
- `test/stack/helpers.ts` gains:
  - `resetA05Portal(): Promise<void>`, which first calls `resetA01Portal()` (R22), then `DELETE`s
    `a05_delegates` and sets every `a05_share_requests` row back to `pending` (Task 11 creates the tables);
  - `resetA05Intranet = clearIntranetTmp`;
  - `shopBase(id, mode)`, and `a05Base(id, mode): string`, which returns `${origin}/v/${id}/${mode}/` **with**
    the trailing slash for all three targets (the lesson's target picks the origin).
- `lesson-quotes.test.ts`: `const A05 = ["default-credentials", "error-handling", "debug-features",
  "exposed-files", "xxe", "cloud-storage", "cors", "clickjacking"]`. `FENCE_LANGUAGES` gains `.conf →
  apache`, so an `apache` fence is checked against the variant's `.conf` files; that is the only quote-tooling
  change.
- `diff.test.ts`: a regression test only. `presenter/src/diff.ts` already reads any `<mode>.*` (`modeFile`),
  and `COMMENT_ONLY` already treats `#` lines as comments, so a folder with `vulnerable.conf`, `fixed.conf`
  and PHP beside them diffs the `.conf` pair with no code change.
- `attacker-pages.test.ts`: its "exactly one `<img>` or `<form>`" rule is scoped to an explicit list of the A01
  decoys (the six `csrf-einvoice*`, `csrf-refund*`, `csrf-sharing*` pages). The frame.js,
  `data-presenter-origin` and no-`style=` rules keep applying to every page, the new ones included.

- [ ] **Step 1: Failing tests.**
  - Unit:
    - the collector's `PAGES` match `ATTACKER_PAGES` (the existing comparison);
    - "the CORS pages' CSP allows connect-src to the portal only, and every other page's CSP is
      unchanged";
    - "no attacker page contains `secret-scan`, `{{` after rendering, or an inline script";
    - the victim action's path pattern refuses `csrf/prize-reveal` and `csrf/sharing`;
    - `SIGN_IN_FIELDS` treats `account` and `editor` as sign-in fields;
    - the A05 lesson-quotes directories;
    - the `.conf` diff.
  - Stack (`collector.test.ts`): each new page renders for each mode with the portal base, and
    `/pages/cors.js` and `/pages/clickjack.css` are served with their content types.
- [ ] **Step 2:** FAIL. **Step 3:** Implement.
- [ ] **Step 4:** `npm run check`; under the lock, rebuild `attacker` and `victim`; run `collector` and
  `attacker-pages` stack tests → PASS.
- [ ] **Step 5: Commit** "A05 attacker pages (prize game, refund check), the bot's real click, and the
  A05 test harness".

---

**Every lesson task below has the same steps.** Only the content differs.
1. **Failing stack tests**, named as listed, with `beforeEach` reset and `afterEach(closeTraceCursors)`.
   Fences are taken from the lesson with `demoFence`.
2. Run → FAIL.
3. **Implement** the mode files and their plumbing. Register the variant (`variants/index.ts`, or
   `variants.php`; `exposed-git` registers no PHP, see Task 7). **Write the lesson** to the fence table:
   - Vulnerable tells the whole story;
   - Naive shows the refusal, then the bypass;
   - Fixed shows both refused and the legitimate use;
   - Why quotes the flawed lines; Fix centres on the diff; Recap has the CWE and the cheat sheet;
   - every step has a `guide-<n>-why`.
4. Run → PASS. Add the browser rows (one per mode: play the lesson's `victim`/`victim-link`/`attacker-web`
   steps in the Victim frame, assert the landing text, and that it fits at 1280×800 and 1920×950). Run
   `npx playwright test test/browser/a05-misconfiguration.spec.ts` → PASS. Raise `demo-budget.test.ts`'s
   lesson count by one (R28: 57 → 58 in Task 4, … 65 in Task 11). Then `npm run check` (budget, quotes, guide
   fields).
5. **Commit** with the given message.

Fence tables give, per Demo fence: the part, the fence kind, the exact text, and the guide keys. `<m>` is
the part's mode word (each counts once in the budget).

### Task 4: `default-credentials`: Fjordprint's factory accounts

**Story.** Nordvik's print server runs Fjordprint Print Manager 4.2, a vendor product. Its web console
lives on the intranet. The installer never asked for new passwords, and the vendor's administrator's guide
(linked from the sign-in page, as vendors do) lists the factory accounts. Naive's setup wizard asked for a
new admin password, but it never mentions the hidden `service` account for the vendor's technician. Fixed
ships no built-in accounts: setup creates named accounts with their own passwords, and the built-ins are
disabled.

**Files:**
- `targets/intranet/src/variants/default-credentials/{vulnerable,naive,fixed}.php`;
- `printer.php`, the shared plumbing: pages, sessions and jobs;
- `targets/intranet/www/static/fjordprint.css` (its own vendor look, light). `printer.php`'s page shell is
  its own, so it carries `<html data-presenter-origin="<PRESENTER_ORIGIN>">` and `/static/frame.js` itself,
  as `layout.php` does (the address bar and the stage's stills need both; a test asserts them);
- `targets/intranet/src/variants.php`;
- `content/A05/default-credentials/print-server.md`;
- `test/stack/a05-default-credentials.test.ts`.

**Interfaces:**
- `printer.php`:
  - `printer_app(array $accounts): Closure(Request): Response`;
  - `factory(string $secret): array` (a vendor default, compared with `hash_equals`);
  - `chosen(string $bcryptHash): array` (`password_verify`);
  - the account map is `name => ['role' => 'Administrator'|'Service technician', 'check' => array]`.
  - Sessions are PHP sessions named `FJORDPRINT`, on the mode's path, `HttpOnly`, `SameSite=Lax`. Each
    variant and mode keeps them in its own directory under `/tmp`.
- Routes under the mode's base:
  - `login` (GET/POST, fields `account`, `secret`; footer "Fjordprint Print Manager 4.2 ·
    Administrator's guide");
  - `docs/admin-guide` (public);
  - `queue` (signed in);
  - `jobs/<id>` (signed in);
  - `logout`.
- Mode lines (quoted by the lesson):
  - vulnerable: `'admin' => factory('admin'),` and `'service' => factory('fjordprint'),`;
  - naive: `'admin' => chosen('<bcrypt of Skrivare#Nordvik-2021>'),` and `'service' =>
    factory('fjordprint'),`;
  - fixed: only `'henrik.dahl' => chosen('<bcrypt of Lyktgubbe-Skrivare-77>'),`.
  - The hashes are made once with `password_hash(…, PASSWORD_BCRYPT)`, cost 10, and pasted in.
- **Seeded jobs** (in `printer.php`):
  - 1041: "Board minutes 2021-11 · Management · 6 pages";
  - 1042: "Payslips November 2021 · HR · 38 pages";
  - 1043: "Supplier invoice FG-2021-1188 · Finance · 2 pages".
  - Job 1042's preview shows the first page: "Nordvik AB · Payslip November 2021", then "Ingrid Sandberg ·
    Chief executive officer · 98 500 SEK", "Gustav Eklund · Head of finance · 71 200 SEK" and "Maja
    Lindqvist · Accountant · 43 900 SEK" (names from `data/employees.php`; the figures are invented).
- **Texts:**
  - the guide's table "Default accounts": `admin` / `admin` (Administrator), and `service` / `fjordprint`
    (Service technician, for your Fjordprint partner), then "Change these passwords during setup.";
  - refusal: "Wrong account name or password.";
  - queue: heading "Print queue", and "Signed in as <account> (<role>)".
- **Trace** (`note`):
  - `fjordprint: admin signed in with the factory password`;
  - `fjordprint: service signed in with the factory password`;
  - `fjordprint: sign-in refused for admin`.

**Demo fences** (13 in all, 5 distinct):

| part | kind | text | guide |
|---|---|---|---|
| V | victim-link | `docs/admin-guide` | |
| V | victim | `admin` | field `account` |
| V | victim | `admin` | field `secret`, submit `default` |
| V | victim-link | `jobs/1042` | |
| N | victim | `admin` | field `account` |
| N | victim | `admin` | field `secret`, submit `default` (refused) |
| N | victim | `service` | field `account` |
| N | victim | `fjordprint` | field `secret`, submit `default` (queue) |
| N | victim-link | `jobs/1042` | |
| F | victim | `admin` / `admin` | as above, refused |
| F | victim | `service` / `fjordprint` | as above, refused |

No `copy:` (only sign-ins are typed; `account` is a sign-in field, R19).

- [ ] Steps 1–5. Tests:
  - "vulnerable: the guide lists the defaults; admin/admin opens the queue; job 1042 shows the payslips";
  - "naive: admin/admin is refused; service/fjordprint opens the queue as Service technician";
  - "fixed: both refused; henrik.dahl with his own password opens the queue";
  - "every FJORDPRINT cookie's Path is the mode's base";
  - "every Fjordprint page carries data-presenter-origin and /static/frame.js";
  - the trace lines.
- Commit "A05 default credentials: Fjordprint's factory accounts".

### Task 5: `verbose-errors`: a debug error page with the app's settings

**Story.** The portal has an invoice search with a "From date" field. A date it can't read makes Postgres
throw. The portal runs with its development error page, which (like Django's or Laravel's debug pages)
prints the error, the SQL, the stack, the request and the app's settings. The settings include the
reporting database's URL, password and all. The attacker connects with `psql` and reads every customer's
open invoices. Naive switches the HTML error page to production. But the results page's "Download as JSON"
link leads to the JSON API, which keeps its own error handler, copied from a tutorial. Fixed answers both
with a generic message and a reference, and the details go to the server's log.

**Files:**
- `targets/portal/src/variants/verbose-errors/{vulnerable,naive,fixed}.ts`;
- `search.ts`, the shared plumbing: search page, API, reports pool, `DEBUG_SETTINGS`, the two error renderers;
- `targets/portal/db/init.sql` (the role);
- `docker-compose.yml` (portal env `REPORTS_DATABASE_URL`, `secret-scan:allow`);
- `content/A05/error-handling/debug-error-page.md`;
- `test/stack/a05-verbose-errors.test.ts`;
- `test/unit/portal-a05.test.ts` (the renderers escape everything).

**Interfaces:**
- `init.sql`:
  - `CREATE ROLE portal_reports LOGIN PASSWORD 'DEMO-REPORTS-DB-PASSWORD-NOT-REAL'; -- secret-scan:allow`;
  - `GRANT SELECT (id, username, full_name, email, city) ON customers TO portal_reports;`;
  - `GRANT SELECT ON invoices TO portal_reports;`.
- `search.ts`: `searchRouter(deps: PortalDeps, policy: ErrorPolicy): Router`, with `type ErrorPolicy = {
  page: "detailed" | "generic"; api: "detailed" | "generic" }`. The mode's router mounts `searchRouter`
  beside `createPortal`; neither route exists in `createPortal` (R26). Routes, signed in:
  - `invoices/search?from=<text>`: the form, then the results table and a "Download as JSON" link to
    `api/invoices/search?from=<the same text>`;
  - `api/invoices/search?from=<text>`.
  - Both run `SELECT number, description, amount_sek, status, issued FROM invoices WHERE customer_id = $1 AND
    issued >= $2::date ORDER BY issued DESC` on a pool from `REPORTS_DATABASE_URL`, with bound parameters.
- Mode lines:
  - vulnerable: `page: "detailed", api: "detailed"`;
  - naive: `page: "generic", api: "detailed"`;
  - fixed: `page: "generic", api: "generic"`.
- **`DEBUG_SETTINGS`** (a constant list in `search.ts`, what the debug renderer reports):
  - `NODE_ENV`, reported as the literal `development` (the debug renderer is the development one; the portal's
    own environment is not changed);
  - `REPORTS_DATABASE_URL`, `FETCHER_URL` and `MAIL_URL`, read from `process.env`. Compose gives the portal
    `MAIL_URL: http://10.68.0.15:8025/api/messages` if it has no such variable yet.
- **The detailed page** (`<h1>` "DatabaseError at /invoices/search"), with sections:
  - "Message": `invalid input syntax for type date: "last-week"`;
  - "Query";
  - "Stack" (the real `err.stack`);
  - "Request" (method, path, query);
  - "Settings": `NODE_ENV = development`, `REPORTS_DATABASE_URL =
    postgresql://portal_reports:DEMO-REPORTS-DB-PASSWORD-NOT-REAL@postgres:5432/nordvik`, `FETCHER_URL`,
    `MAIL_URL`.
  - The detailed JSON has the same fields: `error`, `query`, `stack`, `request`, `settings`.
- **Generic:**
  - page: "Something went wrong" and "Reference: <8 hex>";
  - JSON: `{"error":"Something went wrong","reference":"<8 hex>"}`;
  - the details go to `console.error` with the reference.
- **Trace:**
  - `sql` for the query;
  - `note` `error page: detailed, settings shown` and `error: reference 1a2b3c4d, details in the server log`
    (the real reference).

**Demo fences** (14, 6 distinct):

| part | kind | text | guide |
|---|---|---|---|
| V | victim | `anna.berg` | field `customer` |
| V | victim | `midsommar-pole-7` | field `secret`, submit `default` |
| V | victim-link | `invoices/search?from=last-week` | |
| V | attacker-terminal | `psql 'postgresql://portal_reports:DEMO-REPORTS-DB-PASSWORD-NOT-REAL@postgres/nordvik' -c "SELECT c.full_name, c.email, i.number, i.amount_sek FROM customers c JOIN invoices i ON i.customer_id = c.id WHERE i.status <> 'paid' ORDER BY c.id"` | |
| N | victim | the sign-in (2) | |
| N | victim-link | `invoices/search?from=last-week` (generic, with a reference) | |
| N | victim-link | `invoices/search?from=2021-10-01` (results, and the "Download as JSON" link the room can read) | |
| N | victim-link | `api/invoices/search?from=last-week` (the settings, in JSON) | |
| N | attacker-terminal | the same `psql` | |
| F | victim | the sign-in (2) | |
| F | victim-link | `invoices/search?from=last-week` | |
| F | victim-link | `api/invoices/search?from=last-week` | |

No `copy:` (only sign-ins are typed, R19).

- [ ] Steps 1–5. Tests:
  - "vulnerable: the page shows the settings with the reports URL and its password";
  - "naive: the page is generic with a reference; the results page links api/invoices/search; the API
    returns the settings";
  - "fixed: page and API generic, with no `postgresql://`, no `DEMO-REPORTS`, no stack frame (`/\n\s+at /`)
    and no `/app/` path in either";
  - "every mode: from=2021-10-01 lists NV-2021-0159 and NV-2021-0192 for Anna";
  - "psql from the attacker (the lesson's fence, through inAttacker, 10 s) prints erik.lund@nordvik.example
    and NV-2021-0187" (after `resetA05Portal`, R22);
  - "portal_reports cannot read password_hash or customer_settings, and cannot INSERT, UPDATE or DELETE
    anything";
  - the trace lines.
- Commit "A05 verbose errors: a debug page hands out the reporting database".

### Task 6: `debug-switch-user`: the shop's developer toolbar in production

**Story.** The shop was deployed with its developer toolbar on. A strip at the bottom of every page leads
to the profiler `_debug/`. Its Security panel says that **switch user** is on, for any signed-in user: add
`?_switch_user=<customer name>` to any address. Anna signs in, adds `?_switch_user=admin`, and lands in the
back office. Naive turns the toolbar off, but the switch-user listener is not part of the toolbar, so it
still works. Fixed lets only admins switch (and the toolbar is off).

**Files:**
- `targets/shop/src/variants/debug-switch-user/{vulnerable,naive,fixed}.ts`;
- `toolbar.ts`, the shared plumbing: the strip, the profiler page and the switch handler;
- `targets/shop/src/storefront.ts` (two options, below);
- `targets/shop/src/variants/index.ts`;
- `content/A05/debug-features/switch-user.md`;
- `test/stack/a05-debug-switch-user.test.ts`;
- `test/unit/shop-a05.test.ts`.

**Interfaces:**
- `StorefrontOptions` gains:
  - `extend?: (router: Router, ctx: StorefrontContext) => void`, registered before the standard routes;
  - `afterMain?: (req: Request) => Safe | undefined`, appended to every page of the mode.
  - `StorefrontContext = { base: string; cookiePath: string; sessions: Sessions; userOf(req: Request): {
    id: number; username: string; role: string } | undefined }`.
- `toolbar.ts`: `debugToolbar(deps: ShopDeps, policy: DebugPolicy): Pick<StorefrontOptions, "extend" |
  "afterMain">`, with `type DebugPolicy = { toolbar: boolean; canSwitch: (actor: { username: string; role:
  string }) => boolean }`.
- Mode lines:
  - vulnerable: `{ toolbar: true, canSwitch: () => true }`;
  - naive: `{ toolbar: false, canSwitch: () => true }`;
  - fixed: `{ toolbar: false, canSwitch: (actor) => actor.role === "admin" }`.
- **Switching:** any GET with `_switch_user`:
  - no session: 303 to `login`;
  - `canSwitch` false: 403 page "You may not switch to another user.";
  - unknown user: 404 "No such user.";
  - otherwise a new session for the target, remembering `switchedFrom`, then 303 to `admin` for an admin
    or `account` for a customer;
  - `_switch_user=_exit` returns to `switchedFrom`;
  - the cookie path is the mode's base.
- **Strip** (when `toolbar`): "Dev toolbar · 200 · <n> ms · 3 queries · Switch user: on · Profiler", linking
  to `_debug/`.
- **Profiler** `_debug/` (when `toolbar`, else the shop's 404 "Not found"), with panels:
  - Request;
  - Database (the request's queries);
  - Security: "Switch user: on, for any signed-in user. Add ?_switch_user=<customer name> to any address.";
  - Users: the eight shop users with their roles.
- **Trace** (`session`): `switch user: anna.berg → admin (allowed: any signed-in user)` and `switch user:
  anna.berg → admin refused (admins only)`.

**Demo fences** (11, 4 distinct):
- V: `victim` `anna.berg` (field `customer`), `victim` `midsommar-pole-7` (field `secret`, submit), then
  `victim-link` `_debug/`, then `victim-link` `account?_switch_user=admin` (lands on "Welcome back, admin").
- N: the sign-in (2), `victim-link` `_debug/` (Not found), `victim-link` `account?_switch_user=admin`.
- F: the sign-in (2), `victim-link` `account?_switch_user=admin` (refused).
- No `copy:` (only sign-ins are typed, R19).

- [ ] Steps 1–5. Tests:
  - "vulnerable: every page has the strip; the profiler's Security panel names switch user; Anna switches
    to admin and the admin page says Welcome back, admin";
  - "vulnerable: without a session, ?_switch_user redirects to login";
  - "naive: no strip, _debug/ is 404, the switch still lands on admin";
  - "fixed: every _switch_user and _debug/ is the shop's 404 with no Set-Cookie; the admin's back office still
    opens" (Task 6's ruling replaced the plan's admin-only switch);
  - "a switched session is not signed in under another mode's base";
  - the trace lines.
- Commit "A05 debug features: switch user left on in production".

### Task 7: `exposed-git`: the staff handbook deployed with `git pull`

**Story.** The intranet's staff handbook is a small PHP site that IT deploys by `git pull` straight into
the web root. `ffuf` with a wordlist of common leftovers finds `.git/HEAD`, and the folder even lists
itself. `git-dumper` rebuilds the repository. Its history shows that the editor password was once in
`config.php`; a 2021 commit moved it out ("Read the admin password from the server, not the repo"). It
was never changed, so it still opens Handbook admin, with HR's draft. Naive blocks `.git`, but the
deploy script's backup archive of the checkout sits beside it, `.git` included. Fixed serves only the
built site from `public/`, refuses every dotfile and archive, and the password was changed.

**Files:**
- `targets/intranet/src/variants/exposed-git/{vulnerable,naive,fixed}.conf`;
- `targets/intranet/src/variants/exposed-git/handbook/`, the site: `index.php`, `travel.php`,
  `admin/index.php`, `lib.php`, `config.php`;
- `targets/intranet/src/variants/exposed-git/make-repo.sh`;
- `targets/intranet/Dockerfile`: a stage `handbook` from `alpine/git` (`image:tag@sha256:<multi-arch
  digest>`, as the containment test requires) runs `make-repo.sh` into `/out`; the final stage copies
  `/out/{vulnerable,naive,fixed}` to `/var/www/handbook/`, and ships no git;
- `targets/intranet/zz-nordvik.conf`: `IncludeOptional /var/www/src/variants/exposed-git/*.conf` (R21; a
  static test asserts that no other variant folder holds a `.conf`);
- `targets/intranet/data/handbook-editors.php`;
- `content/A05/exposed-files/git-folder.md`;
- `test/stack/a05-exposed-git.test.ts`.

**Interfaces:**
- **`make-repo.sh`** writes three commits, each with fixed `GIT_AUTHOR_*`/`GIT_COMMITTER_*` names (Henrik
  Dahl, `henrik.dahl@nordvik.example`) and dates, so the object ids are the same on every build:
  1. `2019-03-04T09:12:00+01:00` "Staff handbook site". `config.php` holds `'admin_user' => 'handbook',` and
     `'admin_password' => 'Midnattsol-Handbook-19',`; the script's line carries `# secret-scan:allow`.
  2. `2020-06-11T14:03:00+02:00` "Add the travel policy page".
  3. `2021-09-20T08:47:00+02:00` "Read the admin password from the server, not the repo". `config.php` now
     reads the editor's hash from `/var/www/data/handbook-editors.php`.
- The script's output:
  - `/out/vulnerable/`: the checkout with `.git`;
  - `/out/naive/`: the same, plus `handbook-backup.tar.gz`, the checkout as `handbook/` with `.git`
    included, made reproducibly: `tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -cf -
    handbook | gzip -n` (so its bytes are the same on every build);
  - `/out/fixed/`: the checkout with the site copied into `public/` (no `config.php` history in
    `public/`, no `.git`, no archive).
- **`handbook-editors.php`** returns `['vulnerable' => <bcrypt of Midnattsol-Handbook-19>, 'naive' => <the
  same>, 'fixed' => <bcrypt of Kvällssol-Handbok-22>]`. Vulnerable and Naive never rotated it.
- **The confs** (the lesson quotes them in `apache` fences):

  ```apache
  # vulnerable.conf
  # VULNERABLE ON PURPOSE: A05 exposed-git
  # The web root is the git checkout itself, and Apache lists folders.
  Alias "/v/exposed-git/vulnerable" "/var/www/handbook/vulnerable"
  <Directory "/var/www/handbook/vulnerable">
      Options +Indexes
      Require all granted
  </Directory>
  ```

  - naive.conf: the same Alias to its own checkout, `Options -Indexes`, and `RedirectMatch 404
    "^/v/exposed-git/naive/\.git(/.*)?$"`.
  - fixed.conf: `Alias "/v/exposed-git/fixed" "/var/www/handbook/fixed/public"`, `Options -Indexes`,
    `RedirectMatch 404 "^/v/exposed-git/fixed/(.*/)?\."` and `RedirectMatch 404
    "(?i)^/v/exposed-git/fixed/.*\.(tar\.gz|tgz|zip|bak|old|sql|swp)$"`.
- **Handbook admin** (`admin/index.php`, using `nordvik_page` from `layout.php`):
  - fields `editor` and `secret`;
  - refusal "Wrong editor name or password.";
  - landing: heading "Handbook admin", "Signed in as handbook", and a "Drafts" list whose first item is
    "Salary review 2022 (HR only, draft)", with three lines of figures.
- Pages Apache draws itself (the `Index of` listing, plain files) have no `frame.js` (Global Constraints).
- **Trace:** the admin page posts `session` `handbook: editor signed in` and `handbook: sign-in refused`.
  Apache's static answers post nothing, and the lesson says the trace stays quiet while the files are
  downloaded ("no application code ran").

**Demo fences** (18, 9 distinct; at the cap, so add nothing):

| part | kind | text |
|---|---|---|
| V | attacker-terminal | `ffuf -s -mc 200 -w /opt/wordlists/a05-leftovers.txt -u http://intranet:8080/v/exposed-git/vulnerable/FUZZ` |
| V | victim-link | `.git/` |
| V | attacker-terminal | `rm -rf ~/handbook-vulnerable && git-dumper http://intranet:8080/v/exposed-git/vulnerable/.git/ ~/handbook-vulnerable` |
| V | attacker-terminal | `git --no-pager -C ~/handbook-vulnerable log -p -S admin_password` |
| V | victim-link | `admin/` |
| V | victim | `handbook` (field `editor`) |
| V | victim | `Midnattsol-Handbook-19` (field `secret`, submit) |
| N | attacker-terminal | the `ffuf` line for naive (finds `handbook-backup.tar.gz` only) |
| N | victim-link | `.git/` (404) |
| N | attacker-terminal | `mkdir -p ~/naive && curl -s http://intranet:8080/v/exposed-git/naive/handbook-backup.tar.gz \| tar xz -C ~/naive` |
| N | attacker-terminal | `git --no-pager -C ~/naive/handbook log -p -S admin_password` |
| N | victim-link | `admin/` |
| N | victim | the sign-in (2) |
| F | attacker-terminal | the `ffuf` line for fixed (nothing) |
| F | victim-link | `admin/` |
| F | victim | the sign-in with the old password (2), refused |

The `ffuf` and `admin/` fences count once each (they differ only in the mode word); the two `git log`
fences differ in the folder, so they count twice. Both `git-dumper` and the archive fence can be run again
(R27: the `rm -rf` and `mkdir -p` keep a second run or "Reset and replay" working). No `copy:` (only sign-ins
are typed; `editor` is a sign-in field, R19).

- [ ] Steps 1–5. Tests:
  - "the repository's head commit id is the same on two builds" (static: run `make-repo.sh` twice in a
    container and compare `git rev-parse HEAD`);
  - "vulnerable: ffuf lists .git/HEAD and .git/config; .git/ is an Index of; git-dumper restores
    config.php's history; the old password opens Handbook admin with the salary draft";
  - "naive: every Review Focus 2 spelling of .git answers 404 with no body from the repo; ffuf finds only
    handbook-backup.tar.gz; the archive's history has the password; it opens Handbook admin";
  - "fixed: ffuf finds nothing; .git/HEAD, .env, config.php and the archive (any case) are 404; the old
    password is refused; index.php is 200; Kvällssol-Handbok-22 opens Handbook admin";
  - "each mode's conf patterns match only its own base" (request the vulnerable `.git/HEAD` path under
    naive and fixed, and back);
  - the trace lines.
- Commit "A05 exposed .git: the handbook's history keeps its admin password".

### Task 8: `xxe-file-read`: Finance's supplier e-invoice import

**Story.** Suppliers send e-invoices as XML. Finance pastes one into Finance → Supplier e-invoices and gets
a preview before import. The parser expands entities from a DOCTYPE, so an "invoice" whose note is an
external entity shows a file of the server in the preview: first `/etc/passwd`, then the payment run's SFTP
credentials. Naive refuses `file://` in the text, but libxml also takes a bare path. Fixed parses without
entity expansion or DTD loading and refuses any DOCTYPE.

**Files:**
- `targets/intranet/src/variants/xxe-file-read/{vulnerable,naive,fixed}.php`;
- `import.php`, the shared plumbing: the page, the preview and the field reader;
- `targets/intranet/Dockerfile`: writes `/var/www/data/finance/bankgirot.ini` with one `RUN printf … #
  secret-scan:allow` (R14), mode `0444`, owner root, **before** `USER www-data` (after it, the write would
  fail);
- `targets/intranet/src/variants.php`;
- `content/A05/xxe/invoice-import.md`;
- `test/stack/a05-xxe-file-read.test.ts`.

**Interfaces:**
- `import.php`: `invoice_import(Closure $parse): Closure(Request): Response`, where `$parse(string $xml):
  DOMDocument|string` returns a refusal message as a string.
  - Route `finance/import`: GET shows the form; POST field `xml` (a textarea, at most 64 KB) with the button
    "Preview import".
  - The preview table: Supplier, Invoice number, Amount (SEK), Note. Note is in a `<pre>`, escaped, cut at
    4 KB.
- Mode lines:
  - vulnerable: `$doc->loadXML($xml, LIBXML_NOENT | LIBXML_DTDLOAD);`;
  - naive: `if (stripos($xml, 'file://') !== false) { return 'Invoices may not point to files.'; }` before the
    same load;
  - fixed: `$doc->loadXML($xml, LIBXML_NONET);`, then `if ($doc->doctype !== null) { return 'Invoices with a
    DOCTYPE are not accepted.'; }`.
  - A parse failure in any mode: "That is not a valid e-invoice.".
- `bankgirot.ini`: `; Bankgirot file transfer: the weekly supplier payment run`, then `host =
  sftp.bankgirot.example`, `user = nordvik-payments`, `password = DEMO-BANKGIROT-SFTP-NOT-REAL`.
- **Trace** (`note`):
  - `invoice import: DOCTYPE with external entity → expanded`;
  - `invoice import: refused (file://)`;
  - `invoice import: refused (DOCTYPE)`.

**Payloads** (one line each, field `xml`, submit `default`):
- P1 (V): `<?xml version="1.0"?><!DOCTYPE Invoice [<!ENTITY note SYSTEM "file:///etc/passwd">]><Invoice><Supplier>Fjällgear AB</Supplier><Number>FG-2021-1188</Number><Amount>12450</Amount><Note>&note;</Note></Invoice>`
- P2 (V; refused on N): the same with `file:///var/www/data/finance/bankgirot.ini`.
- P3 (N bypass; refused on F): the same with `SYSTEM "/var/www/data/finance/bankgirot.ini"`.
- Legit (F): `<?xml version="1.0"?><Invoice><Supplier>Fjällgear AB</Supplier><Number>FG-2021-1188</Number><Amount>12450</Amount><Note>Winter boots, 30 pairs</Note></Invoice>`.

**Demo fences** (6, 4 distinct): V P1, P2; N P2, P3; F P3, legit.
`copy: 1`.

- [ ] Steps 1–5. Tests:
  - "vulnerable: P1 shows root:x:0:0: in the note; P2 shows DEMO-BANKGIROT-SFTP-NOT-REAL";
  - "naive: P2 is refused with Invoices may not point to files.; P3 shows the password";
  - "fixed: P1, P2 and P3 are refused with the DOCTYPE message; the legit invoice previews Fjällgear AB
    and 12 450";
  - Review Focus 3 on Fixed: a parameter entity, a `PUBLIC "x" "/etc/passwd"` id, UTF-16 with a BOM,
    `xi:include` and a DOCTYPE after a comment are all refused or show no file content;
  - "vulnerable: a billion-laughs document is refused within 2 s and /healthz.php still answers ok";
  - the trace lines.
- Commit "A05 XXE: the e-invoice import reads the server's files".

### Task 9: `public-bucket`: the shop's assets bucket lists itself

**Story.** The shop's product photos come from a bucket behind Nordvik's CDN at `assets/`. The warehouse's
label printer saves each day's shipping labels to the same bucket. The bucket lets anyone list it, so the
CDN's root shows S3's listing, and `labels/2021-11-30/` is in it. One click shows Erik's shipping label: his
name, home address and phone. Naive took "everyone" off the listing. The refusal names the bucket, and its
ACL still grants READ to *Authenticated Users*, which means any AWS account, the attacker's free one
included. Fixed allows only `GetObject` on `products/*`, and no listing. This is not A01's forced browsing:
nothing is guessed; the storage itself tells anyone who asks (R18).

**Files:**
- `targets/shop/src/a05/cdn.ts`, registered for all three modes of `public-bucket` in
  `targets/shop/src/variants/index.ts`. The deciding code is the bucket config from Task 2.
- `targets/shop/src/storefront.ts`: an optional `productImage?: (p: Product) => string | undefined`.
- `content/A05/cloud-storage/public-bucket.md`;
- `test/stack/a05-public-bucket.test.ts`.

**Interfaces:**
- `cdn.ts`: `cdnStorefront(deps: ShopDeps): Router` is the storefront with:
  - `productImage` from the map `PRODUCT_IMAGES = { 1: "birch-cutting-board", 2: "wool-blanket", 5:
    "lingonberry-jam" }` (product id → `assets/products/<name>.svg`); products without an entry show no
    image;
  - `GET products`, which `cdn.ts` mounts itself with the existing `productsPage` view (the storefront has no
    `products` route of its own; only `sqli-sqlmap` mounts that view today);
  - `GET assets/` → `GET <STORAGE_URL>/nordvik-shop-assets-<mode>/` (ListObjects v1, unsigned);
  - `GET assets/<key>` → `GET <STORAGE_URL>/<bucket>/<key>`, where the key matches
    `^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$`, with no `..` and no `//`; anything else gets the CDN's own
    `400 InvalidRequest` XML.
  - The CDN forwards no query string and no cookie, passes `Content-Type`, `ETag`, `Last-Modified` and the
    status code, and adds `x-cache: Miss from cdn` and `via: 1.1 cdn.nordvik-cloud.example`.
  - 3 s timeout; the body is capped at 1 MiB.
- **Trace** (`fetch`): `cdn: GET /nordvik-shop-assets-<mode>/ → 200 ListBucketResult (6 keys)` or `→ 403
  AccessDenied`.
- The XML answers carry no `frame.js` (Global Constraints). The SVG labels render as pictures in the
  sandboxed Victim frame.

**Demo fences** (8, 3 distinct):
- V: `victim-link` `assets/` (the listing, with `labels/2021-11-30/order-1042.svg`), then `victim-link`
  `assets/labels/2021-11-30/order-1042.svg` (Erik's label, a picture).
- N: `victim-link` `assets/` (`AccessDenied`, with `<Resource>/nordvik-shop-assets-naive/</Resource>`: the
  bucket's name), then `attacker-terminal` `aws s3 ls s3://nordvik-shop-assets-naive --recursive`, then
  `victim-link` the label.
- F: `victim-link` `assets/`, the `aws` fence for fixed, `victim-link` the label: all `AccessDenied`.
- The What says the attacker's AWS profile is their own account, made for free, and that "Authenticated
  Users" means any AWS account, not Nordvik's.

- [ ] Steps 1–5. Tests:
  - "vulnerable: assets/ is a ListBucketResult naming the three labels; order-1042.svg is image/svg+xml with
    Erik Lund and Kungsgatan 12";
  - "naive: assets/ is AccessDenied naming the bucket; the lesson's aws fence (through inAttacker, 10 s) lists
    the labels; the label through the CDN is Erik's";
  - "fixed: assets/, the label and aws s3 ls are AccessDenied; products/wool-blanket.svg loads as
    image/svg+xml";
  - Review Focus 2's CDN paths;
  - "the products page shows three product images from assets/";
  - browser rows: the label shows in the Victim frame as an image with text (the frame's document is an
    `svg` root containing "Erik Lund"), not a download;
  - the trace lines.
- Commit "A05 public bucket: a listable assets bucket and an Authenticated Users grant".

### Task 10: `cors-reflect-origin`: the account API trusts any origin

**Story.** The Overview's account widget calls `api/account`. A partner dashboard needed it too, so the API
answers with `Access-Control-Allow-Origin` set to whatever `Origin` asks, and
`Access-Control-Allow-Credentials: true`. Erik, signed in, visits the attacker's "check your refund" page.
Its script reads his account and refund details from the portal, shows them, and sends them home. Naive
checks the origin in the preflight only; the attacker drops the header that caused the preflight. Fixed
allows exactly the partner's origin on every response.

**Files:**
- `targets/portal/src/variants/cors-reflect-origin/{vulnerable,naive,fixed}.ts`;
- `account-api.ts`, the shared plumbing: the API, the Overview widget and the CORS middleware;
- `targets/portal/src/public/a05/account-widget.js`, which sends `X-Requested-With: XMLHttpRequest`;
- `content/A05/cors/reflected-origin.md`;
- `test/stack/a05-cors-reflect-origin.test.ts`.

**Interfaces:**
- `account-api.ts`: `accountApiRouter(deps: PortalDeps, policy: CorsPolicy): Router`, with `type CorsPolicy =
  { preflight: (origin: string | undefined) => string | undefined; response: (origin: string | undefined)
  => string | undefined }`.
  - When a function returns a value, the answer carries it as `Access-Control-Allow-Origin` with
    `Access-Control-Allow-Credentials: true`. Every answer carries `Vary: Origin`.
  - The preflight also allows `GET` and the header `X-Requested-With`, `Max-Age` 0.
  - `GET api/account` (signed in) answers `{"customer":"erik.lund","name":"Erik Lund","email":
    "erik.lund@nordvik.example","city":"Uppsala","refundAccount":"SE00 1111 2222 3333 4444 5555",
    "openInvoices":1}`; signed out it answers 401 `{"error":"Sign in first."}`.
- `TRUSTED = ["https://partners.nordvik.example"]`, exported from `account-api.ts`.
- Mode lines:
  - vulnerable: `preflight: (origin) => origin, response: (origin) => origin`;
  - naive: `preflight: (origin) => (origin && TRUSTED.includes(origin) ? origin : undefined), response:
    (origin) => origin`;
  - fixed: both are the allowlist function.
- **Trace** (`note`):
  - `cors: preflight from http://127.0.0.1:8091 → allowed`;
  - `cors: GET api/account from http://127.0.0.1:8091 → allowed with credentials`;
  - `cors: … → refused (not on the list)`.
- The lesson's Why says it in one line: every `127.0.0.1` port is the same site but not the same origin.
  CORS is about origins, so the attacker's 8091 is foreign to the portal's 8082. The Lax cookie goes along
  because the two are the same site; across sites, an API used by a partner's dashboard has a
  `SameSite=None` cookie, and the attack is the same.

**Demo fences** (13, 5 distinct):
- V: `victim` `erik.lund` (field `customer`), `victim` `lingonberry-2021` (field `secret`, submit), then
  `attacker-web` `csrf/cors-account` (the page greets Erik with his refund account), then `attacker-web`
  `loot/oob` (the row `/oob/vulnerable/refund/erik.lund/SE0011112222333344445555`).
- N: the sign-in (2), `csrf/cors-account` ("We could not reach your Nordvik account."),
  `csrf/cors-account-simple` (greets Erik), `loot/oob`.
- F: the sign-in (2), `csrf/cors-account`, `csrf/cors-account-simple` (both cannot reach).
- No `copy:` (only sign-ins are typed, R19).

- [ ] Steps 1–5. Tests (with Node's `fetch` and explicit `Origin` headers, then the Victim pane rows):
  - "vulnerable: OPTIONS and GET echo http://127.0.0.1:8091 with credentials";
  - "naive: OPTIONS from 8091 has no ACAO, GET echoes it";
  - "fixed: neither echoes 8091; the partner origin gets ACAO and Vary: Origin on OPTIONS and GET";
  - Review Focus 4 on Fixed: `null`, `http://127.0.0.1:8082.evil.example`, `https://partners.nordvik.example/`,
    `HTTPS://PARTNERS.NORDVIK.EXAMPLE` and a 404 path are not echoed;
  - browser rows: V and N-simple land "Hi Erik Lund!", and the collector logs the refund path for the
    mode; N-plain and F show "We could not reach your Nordvik account." and the collector logs nothing
    for the mode;
  - the trace lines.
- Commit "A05 CORS: the account API echoes any origin with credentials".

### Task 11: `clickjacking`: a prize game over the portal's Accept button

**Story.** Anna asks Erik, through the portal, to share his invoices; he'd never agree. The portal sends no
`frame-ancestors`, so Anna's prize-game page frames the portal's sharing request page, invisible, with its
Accept button exactly under "Claim your prize". Erik, signed in, clicks the prize, and Anna can now see his
invoices. The form's CSRF token does not help, because the click happens on the real page. The Why says
that in one sentence against A01's `csrf-token-unchecked`, which ends the same way through a forged request
(R25). Naive adds the header to the Account pages only, and the same request has an Accept button on the
Overview. Fixed sends it on every response.

**Files:**
- `targets/portal/src/variants/clickjacking/{vulnerable,naive,fixed}.ts`;
- `requests.ts`, the shared plumbing: requests page, Overview card, accept/decline, Sharing and Shared with
  you, the framing middleware;
- `targets/portal/db/init.sql`: tables, seed and grants;
- `content/A05/clickjacking/hidden-frame.md`;
- `test/stack/a05-clickjacking.test.ts`.

**Interfaces:**
- `init.sql`:
  - `a05_share_requests (id SERIAL PRIMARY KEY, scope VARCHAR(80) NOT NULL, owner_id INT NOT NULL REFERENCES
    customers(id), requester_id INT NOT NULL REFERENCES customers(id), status VARCHAR(8) NOT NULL DEFAULT
    'pending')`;
  - `a05_delegates (scope VARCHAR(80) NOT NULL, owner_id INT NOT NULL, delegate_id INT NOT NULL, PRIMARY KEY
    (scope, owner_id, delegate_id))`;
  - seed: one pending request from Anna (3) to Erik (2) for each `clickjacking/<mode>`;
  - `GRANT SELECT, UPDATE (status) ON a05_share_requests` and `GRANT SELECT, INSERT ON a05_delegates` to
    `portal`.
- `requests.ts`: `clickjackingRouter(deps: PortalDeps, frameAncestors: FrameAncestors): Router`, with `type
  FrameAncestors = (path: string, own: string) => string | undefined`.
  - `path` is `req.path` relative to the mode's mount (`/account/sharing/requests`, `/overview`).
  - `own` is the site's allowed ancestor, `PRESENTER_ORIGIN` (R10).
  - The router's first middleware removes the portal-wide CSP and, when the function returns a value, sets
    `Content-Security-Policy: frame-ancestors <value>`. It runs on every answer of the mode, 404 and errors
    included.
  - It is mounted before `createPortal`'s router, and its `GET overview` renders the standard Overview view
    with the request card above it.
- Mode lines:
  - vulnerable: `const frameAncestors: FrameAncestors = () => undefined;`;
  - naive: `(path, own) => (path.startsWith("/account/") ? own : undefined)`;
  - fixed: `(_path, own) => own`.
- **Pages:**
  - `account/sharing/requests`: "Anna Berg asks to see your invoices." and a form `id="request-accept"`, POST
    `account/sharing/requests/<id>/accept`, with the session's CSRF token and the button "Accept";
  - `overview`: a card with the same text and form `id="overview-accept"`;
  - `account/sharing`: "Anna Berg can see your invoices." once accepted, else "Nobody else can see your
    invoices.";
  - `shared`: Anna's "Shared with you: Erik Lund, 3 invoices".
  - Both forms sit at the top of their page's main column. `clickjack.css`'s offsets for `.requests` and
    `.overview` (Task 3, R24, measured in spike 1) put each Accept button inside the 360×64 window at 1280 and
    1920 widths.
- **Trace:**
  - `note` `framing: no frame-ancestors on /account/sharing/requests`;
  - `note` `framing: frame-ancestors on /account/sharing/requests`;
  - `session` `sharing: erik.lund accepted anna.berg`.

**Demo fences** (15, 7 distinct):
- V: `victim` `erik.lund`, `victim` `lingonberry-2021` (submit), then `attacker-web` `csrf/prize-reveal` (the
  requests page, half-visible, under the bait), then `victim-bot` `erik-plays-attacker-game csrf/prize`,
  then `victim-link` `account/sharing` ("Anna Berg can see your invoices.").
- N: the sign-in (2), `attacker-web` `csrf/prize-reveal` (the frame shows Chromium's refusal),
  `attacker-web` `csrf/prize-overview-reveal` (the Overview card lines up), `victim-bot`
  `erik-plays-attacker-game csrf/prize-overview`, `victim-link` `account/sharing`.
- F: the sign-in (2), `attacker-web` `csrf/prize-reveal`, `attacker-web` `csrf/prize-overview-reveal` (both
  refused).
- No `copy:` (only sign-ins are typed, R19). The What opens with one sentence on why the bot clicks (Erik is
  someone else, and only a real click reaches a frame from another origin).

- [ ] Steps 1–5. Tests:
  - headers: "vulnerable: no frame-ancestors on any route"; "naive: frame-ancestors on /account/* only, none
    on /overview"; "fixed: frame-ancestors on 200, 303, 404 and 500 answers" (Review Focus 4);
  - "vulnerable: the bot's log has `frame: <the portal's requests URL>`, and Erik's Sharing page shows Anna";
  - "naive: the bot on csrf/prize logs `frame: chrome-error://…` and the request stays pending; on
    csrf/prize-overview it logs the portal's Overview URL and accepts";
  - "fixed: both runs log `frame: chrome-error://…`, and nothing changes" (R24: a missed click cannot pass);
  - "the accept POST without the token is refused in every mode" (the token is real, and clickjacking goes
    around it);
  - browser rows: in the build view, the frame's `#request-accept` is visible inside `.window` on V, and on N
    and F the frame's URL is Chromium's error page (`chrome-error://`); the Victim pane still shows the Fixed
    portal's own pages;
  - the trace lines.
- Commit "A05 clickjacking: a prize game clicks the portal's Accept".

### Task 12: Every Fixed against every payload, and the hardening sweep

**Files:** Create `test/stack/a05-fixed-matrix.test.ts`. Modify the Fixed files only for what it finds.

**Interfaces:** Consumes every A05 lesson's fences through `demoFences(<lesson>, kind)` and the helpers
from Task 3.

- [ ] **Step 1: Write the matrix.**
  - For each Fixed mode, run its own lesson's Vulnerable and Naive payloads. The answer is the lesson's
    Fixed refusal, and the legitimate use from Review Focus 1 still works.
  - The cross-cutting sweep over every A05 Fixed base:
    - `ffuf` with `a05-leftovers.txt` finds nothing;
    - no answer contains `REPORTS_DATABASE_URL`, `DEMO-`, a stack frame (`/\n\s+at /`), `/app/targets/`,
      "Switch user: on" or `ListBucketResult`;
    - no answer echoes `Origin: http://127.0.0.1:8091`;
    - every HTML answer carries a `frame-ancestors` that does not include the collector's origin;
    - no answer carries `X-Powered-By`.
- [ ] **Step 2:** Run `node --test test/stack/a05-fixed-matrix.test.ts`. A failure is a Fixed bug: fix it
  in that variant's `fixed.*` (a failing test first, in the variant's own file), then re-run the variant
  and the matrix.
- [ ] **Step 3:** `semgrep scan --config p/default --severity ERROR --error --metrics off` on the A05
  folders → no findings. With `--disable-nosem`, every reported line is a marked line with its rule id.
- [ ] **Step 4: Commit** "A05: every Fixed mode refuses every lesson's payload".

### Task 13: Docs, standards, screenshots and the whole suite

**Files:**
- `README.md`:
  - the eight A05 lessons;
  - the `storage` stand-in (what it is, and that it is not published);
  - the settings table: storage's `LISTEN`, the shop's `STORAGE_URL`, and the portal's `REPORTS_DATABASE_URL`
    and `MAIL_URL`, each with its default;
  - a screenshot grid with captions: Fjordprint's queue, the debug page's settings, the shop's switch to
    admin, `Index of …/.git`, the XXE preview, the bucket's listing, the attacker's refund page, and the
    clickjacking build view.
- `CHANGELOG.md`: under Unreleased, "A05 Security Misconfiguration: 8 lessons", the storage stand-in, the
  attacker's new tools.
- `CLAUDE.md`:
  - Status (A05 live, with one line per lesson);
  - Layout (A05 code per system, `storage`, the Apache confs as mode files, the new attacker pages and the
    bot action, the lesson-quotes directories);
  - Network layout (`storage` at `10.68.0.16:9000`; fixed addresses `.11`–`.16`, `.20`);
  - the A05 rules (R15's per-mode state, R14's file, R13's CSP, R23's pagers);
  - the stale use-cookie wording: `phish/use-cookie/<mode>` is now `phish/use-cookie-<variant>` everywhere it is
    still written the old way (the stack-lock rule was fixed in Task 1).
- `SECURITY.md`:
  - `storage` in the trust-boundaries table;
  - the collector's CORS pages' `connect-src`;
  - the bot's real click;
  - the `portal_reports` role (read-only, reachable from the attacker box as every `nordvik` database is);
  - the Apache includes.
- `docs/backlog.md`:
  - R4 (a profile later);
  - O1 below;
  - anything the run found;
  - the accepted items: Apache-drawn pages and the bucket's XML have no stills, and each such stage step
    waits up to 3 s for one (`SNAPSHOT_WAIT_MS`) before showing the live view; the bucket stand-in implements
    only the requests the lessons make.
- `.claude-standards`: every new vulnerable file with its Semgrep result, the realistic demo passwords,
  and R14.
- `docs/screenshots/*`. **No version bump** (R16).

- [ ] **Step 1:** Semgrep on the whole repo (as Task 12 Step 3) → no findings.
- [ ] **Step 2:** `npm run check`. Then, holding the machine-wide lock (R17) and with no presenter tab open,
  `docker compose down && docker compose up -d --build --wait && npm run test:stack && npm run test:browser` →
  all PASS. Afterwards, say in the report that the shared stack now runs a05's images and bind mounts until
  main is rebuilt.
  Note the added run time.
- [ ] **Step 3:** Retake the screenshots (1280 px, light theme), and update the README grid with a caption
  under each image.
- [ ] **Step 4:** Present each A05 lesson once on the stage in Chromium at 1280×800 and 1920×950: the
  Vulnerable part end to end, then the fix slide. Then Naive and Fixed on the lesson page (Send, Copy, the
  switch, Reset). Watch `docker stats storage intranet` during the `git-dumper` and `aws` fences.
- [ ] **Step 5: Commit** "Document the A05 Security Misconfiguration lessons".

---

## Owner decisions (flagged, not decided)

Nothing in this plan widens containment, and nothing built depends on these.

- **O1. A bucket host of its own.** Publishing `storage` on the gateway (for example
  `127.0.0.1:8093`, `frame-ancestors` the presenter) would let the Victim pane show the bucket's own address
  instead of the shop's CDN path. It is a new published port and a gateway change, so it needs the owner.
  The CDN path (R3) is realistic without it.
- **Carried over, unchanged:** the four paused A03 lessons; A02's O1 (real `tcpdump`); A07's question of
  whether ports 8081–8083 should refuse `front` and `nordvik` sources. A05's server-side fences use the
  targets' `nordvik` names (`intranet:8080`, `postgres`, `storage:9000`) and do not depend on the answer.
