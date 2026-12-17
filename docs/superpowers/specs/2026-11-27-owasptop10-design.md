# OWASPtop10: design

Date: 2026-11-27 · Status: draft for approval

## Intent and the why

A web app for **teaching and presenting** the OWASP Top 10 (2021) to developers: a class, a talk,
a team session. The presenter runs it on their own machine with Docker and walks the room through
each category. Every demo is a **real attack on genuinely vulnerable software** running in
containers: a fictional Nordic company, **Nordvik** (placeholder name), whose shop, customer
portal, intranet and internal services get broken into live. Every demo then shows why the attack
worked and how the fix stops it.

Realism is the point. The attacks should feel like breaking into a real company: real databases
with real error messages, a real attacker terminal, real reverse shells, believable seed data.
Nothing is scripted to look like it worked.

The presenter never types an attack. Every command and payload in every step has a copy button,
and terminal commands also have a "send to terminal" button.

It is the presenter's companion to `~/Desktop/code/owasp-lab` (Flask), which is a self-study lab.
OWASPtop10 is built to *explain* attacks in front of a room, not to be worked through alone.

Reference: the old ASP.NET site (`…/VisualStudio/OWASP`) contributes its structure only: a home
page of ten category cards, a table of contents and an About page. Its content is the 2013 list.

**Audience:** developers. Lesson text is code-level: the Why step points at the exact flawed
line, the Fix step centres on the real diff, and each variant links its CWE entry and the matching
OWASP Cheat Sheet. HTTP and cookie basics get a sentence at most. The lesson text is written as part
of the build, in this tone, for the presenter to edit afterwards.

**Success:** the presenter can present any category end to end, or any single variant on its own,
without leaving the app, typing a payload, or fixing a broken container by hand.

## Goals (1.0)

- **All ten 2021 categories at full depth.** Structure: category → vulnerability → variant (e.g.
  A03 → XSS → reflected / stored / DOM-based). The catalogue below is the starting list.
- **Each variant is a five-step story**: What → Demo → Why → Fix → Recap, moved with ← → or by
  clicking. Multi-stage attacks (e.g. listener → inject → upgrade the shell) are numbered
  sub-steps inside Demo.
- **Three-way switch per variant: Vulnerable / Naive fix / Fixed**, where a typical naive fix
  exists (otherwise two positions, said in the content). The same attack succeeds on Vulnerable. On
  Naive fix the first attempt fails and a bypass succeeds. On Fixed both fail. The Fix step shows the
  real code diff.
- **Victim and Attacker side by side** on the Demo step. The Victim pane is the real Nordvik
  system in the browser, logged in as a seeded user where needed. The Attacker pane is a **real
  terminal in the attacker container** (and the attacker's own web pages when a demo needs them).
  A **trace strip** underneath shows what the target did: the SQL it ran, the shell command, the
  outgoing request, the connection that opened. Amended on 2026-11-28 by
  [the realistic-victim design](2026-11-28-realistic-victim-design.md): the Victim pane is a bright
  browser window in both themes, and an exploit always lands on a real page of the target app.
- **Copy everything.** Every command and payload has a copy button, terminal commands also have
  "send to terminal" (it types the command, the presenter presses Enter), and every step has a
  payload hint.
- **Presenter conveniences:** Reset (per variant, per system, or everything), projector mode
  (larger type), keyboard shortcuts (← → steps, `1`/`2`/`3` switch, `R` reset with an in-page
  confirmation and no browser dialogs, `P` projector, `H` hint, `C` copy the current command).
- **Look:** "Birch Paper", chosen from mockups (`.superpowers/brainstorm/…/visual-direction.html`,
  option B). Light and editorial: warm off-white, ink text, hairline borders, a light-weight serif
  headline (self-hosted, e.g. Source Serif 4), lingonberry and fjord-blue accents, and the attacker
  terminal as the one dark surface. It's built on Låda Glass's light tokens (`design=family`, light
  as default). Låda's dark theme gives a dark variant when the system asks for one. **Custom SVG
  line icons for all ten categories**, a Nordvik logo, and a few illustrations (fjord lines). The
  overall feel is sleek, professional and Nordic, with nothing that looks like a stock admin template.
- English only, with lesson text in separate content files. Version shown in the footer and About
  page, read from `package.json`.

## Non-goals

- Self-study lab features: scoring, progress, accounts, difficulty ladders (that's owasp-lab).
- Swedish, hosting, PWA (`pwa=no`: it needs the local container stack).
- Running without Docker.

## Anti-goals (failure even if it works)

- **Reachable from the network.** Every published port binds to `127.0.0.1` only. Nothing is
  published on `0.0.0.0`.
- **Touching the presenter's machine.** Targets and the attacker box sit on an `internal: true`
  Docker network: no internet, no route to the host. No container gets the Docker socket except
  the reset helper, and that one exposes nothing but "restart these labelled containers".
- **A compromise that outlives Reset.** Target containers run with read-only root file systems and
  throwaway `tmpfs` scratch space, `no-new-privileges`, and minimal capabilities. Reset restarts
  them from the image and reseeds the databases.
- **Vulnerabilities leaking into the presenter app.** The presenter app (lessons, navigation,
  Reset, trace) is held to the normal security standards. It treats everything that comes from the
  targets (trace events, terminal output) as untrusted.
- **Fake demos.** A demo that "succeeds" because it was scripted rather than because the software is
  vulnerable. Tests prove every variant (see Testing).

## Variant catalogue (starting list)

The builder may merge, split or reorder variants and refine payloads, as long as each story holds.
Counts are approximate, about 90 in total.

**A01 Broken Access Control (≈12):** IDOR on numeric IDs (invoices) · IDOR through a leaked
UUID in an API listing · horizontal privilege escalation (another customer's account) · vertical
escalation (customer → admin API) · missing function-level check (hidden admin route) · forced
browsing to unlinked pages · mass assignment (`"role":"admin"` in a profile update) · path
traversal file read (`../../etc/passwd`) · traversal filter bypass (`....//`, URL encoding) · CSRF on
a GET action · CSRF auto-submitted POST form · CSRF with a token that isn't validated · open
redirect into a phishing page.

**A02 Cryptographic Failures (≈9):** credentials sniffed over plain HTTP (`tcpdump` on the
attacker box) · unsalted MD5 password table cracked with a wordlist (john/hashcat) · weak SHA-1
with a static salt · AES-ECB cookie block-shuffling to forge a role · hardcoded key found in a
JavaScript bundle · JWT `alg: none` · JWT with a weak HS256 secret, cracked · predictable reset
token from a non-cryptographic random generator · sensitive data stored in the browser's
`localStorage`.

**A03 Injection (≈22):**
- *SQL:* auth bypass · error-based (MySQL `extractvalue`, Postgres cast errors) · UNION-based
  enumeration step by step (version → databases → tables → columns → users → password hashes) ·
  boolean-blind · time-blind (`SLEEP`, `pg_sleep`) · second-order · automated with `sqlmap` ·
  stacked queries to RCE (Postgres `COPY … TO PROGRAM`).
- *NoSQL:* operator injection login bypass (`{"$ne": null}`).
- *XSS:* reflected · stored · DOM-based (`location.hash` → `innerHTML`) · session-cookie theft to
  the attacker's collector · keylogger payload · filter bypasses (event handlers, SVG).
- *Command injection:* appending commands (`;`, `&&`, `|`, `$( )`) · blind command injection via
  timing and an out-of-band callback to the attacker box · code execution (server-side `eval`) ·
  **reverse shell** (listener on the attacker box → inject → TTY upgrade → look around).
- *SSTI:* template injection to RCE.

**A04 Insecure Design (≈7):** negative quantity refund · coupon reuse/stacking · client-trusted
price · skipping a checkout step · race condition double-spending a gift card · unlimited OTP
attempts by design · password reset poisoning via the Host header.

**A05 Security Misconfiguration (≈10):** default admin credentials · verbose stack traces · directory
listing · exposed `.git` → source download · exposed `.env`/backup file · debug console left on ·
CORS reflecting any origin with credentials · missing headers → clickjacking · XXE file read · a
public storage bucket (a local S3-compatible container).

**A06 Vulnerable and Outdated Components (≈6):** **Log4Shell** against a real vulnerable Java
service, with JNDI to an LDAP server on the attacker box · **Shellshock** against a Bash CGI script ·
outdated jQuery XSS · lodash prototype pollution → admin · finding the vulnerable versions
(`npm audit`, a scanner on the attacker box) · a vulnerable image-processing library.

**A07 Identification and Authentication Failures (≈11):** brute force with `hydra` · credential
stuffing from a leaked list · password spraying · user enumeration through error messages ·
user enumeration through response timing · session fixation · session not invalidated on logout ·
session ID in the URL · predictable reset token · MFA code brute force · MFA step skipped.

**A08 Software and Data Integrity Failures (≈6):** insecure deserialization to RCE (a real
vulnerable Node package) · unsigned cookie tampering · a JWT whose signature isn't verified ·
dependency confusion against a local npm registry container · a script loaded without SRI being
swapped · an unsigned "auto-update" downloaded and run.

**A09 Security Logging and Monitoring Failures (≈5):** a full attack leaves no trace in the logs ·
logs leak passwords and tokens · log injection forging entries · brute force without alerting.
Fixed shows useful logs and an alert in a small log-viewer pane · deleting the logs after an RCE
(logs not shipped off the box).

**A10 Server-Side Request Forgery (≈8):** link preview reaching an internal admin page · cloud
metadata credentials (a fake metadata service on `169.254.169.254` inside the Docker network) ·
port scanning the internal network through the fetcher · blind SSRF with an out-of-band callback ·
filter bypasses (decimal/hex IPs, redirects) · `file://` reading local files · `gopher://` to the
internal Redis → RCE.

Fake secrets in seeds (metadata keys, hashes, tokens) use formats that are obviously fake and
don't match secret-scanner patterns (e.g. `DEMO-ACCESS-KEY-NOT-REAL`). Cracked passwords come from a
small wordlist that ships in the repo.

## Architecture

**One Docker Compose stack** (`docker compose up`), chosen over a container per demo (that would
give the presenter app root-equivalent Docker control) and one big container (one RCE would own
everything, with no network pivoting and an all-or-nothing reset).

| Service | Stack (target's choice for realism) | Published on 127.0.0.1 | Role |
|---|---|---|---|
| `presenter` | Node ≥ 24 / TypeScript / Express 5 | yes | lessons, switch, trace, Reset, copy |
| `shop` | Node / Express + MySQL | yes (Victim pane) | Nordvik web shop: SQLi, XSS, A04 logic |
| `portal` | Node / Express + Postgres | yes (Victim pane) | customer portal: auth, sessions, IDOR, JWT |
| `intranet` | PHP + Apache | yes (Victim pane) | employee intranet: command injection, traversal, Shellshock CGI |
| `internal-api` | Node or Python | no (internal only) | reachable only through SSRF or a pivot |
| `legacy-java` | Java (Log4j 2.14) | no | Log4Shell |
| `metadata` | tiny HTTP service | no | fake cloud metadata at `169.254.169.254` |
| `redis`, `mysql`, `postgres`, `s3`, `npm-registry` | official images | no | data and infrastructure |
| `attacker` | Debian/Kali-based | terminal yes | real tools (`nc`, `curl`, `sqlmap`, `hydra`, `john`, `tcpdump`), web terminal, attacker web pages (collector, CSRF page, LDAP/JNDI server) |
| `victim` | headless Chromium + a small scheduler | no | **automated victims** with seeded identities (e.g. "Erik from finance", an admin): they log in, read comments, open links and reset emails, and log in over plain HTTP for the sniffing demo. Triggered from the lesson ("Erik opens the page") or on a loop. Their requests are real and show in the trace. The presenter can always play the victim themselves instead. |
| `mail` | mail catcher | Victim pane only | Nordvik's mailboxes (reset emails, phishing) |
| `resetter` | tiny service + Docker socket | no | only "restart containers labelled `nordvik`" + reseed |

- **Networks:** `nordvik` is internal-only: targets, databases, attacker, with no internet and no
  host route. The presenter joins it plus a published bridge. Published ports are separate origins,
  so a stored-XSS payload on the shop can't read the presenter app. Whether panes use per-port
  origins or `*.nordvik.localhost` names behind a proxy is the builder's call. Either way the
  builder must check that the CSRF and `SameSite` lessons match what browsers really do with it.
- **Capabilities:** only the `attacker` box gets `NET_RAW`/`NET_ADMIN` (for sniffing and ARP
  spoofing on the offline network). Targets and victims keep minimal capabilities.
- **Platforms:** Apple Silicon (arm64, the presenter's machine: 64 GB, Docker Desktop) first. Images
  also build for x86-64, for Windows and CI. Deliberately old components without arm64 images are
  built from source or run emulated.
- **Profiles:** a plain `docker compose up` starts the core (presenter, Nordvik's main systems,
  databases, attacker, victim, mail, resetter). Heavy or category-specific services (`legacy-java`,
  `npm-registry`, `s3`, …) sit behind a Compose profile per category, and the presenter app shows how
  to start a missing one.
- **Browser:** the supported presenting browser is Chromium-based (Edge or Chrome). Safari's
  third-party cookie blocking breaks logged-in embedded panes. The CSRF and `SameSite` lessons
  describe Chromium's real behaviour and note how other browsers differ. Browser tests run on Chromium.
- **Variant modes:** each target serves every variant in all three modes, with the mode in the
  URL (`/v/<variant>/<vulnerable|naive|fixed>/…`). Tests can hit each mode directly, and the Fix
  diff is generated from the real source files.
- **Trace:** targets send events (`sql`, `shell`, `fetch`, `session`, `connection`) to the
  presenter over the internal network. The PHP and Java targets do too, through a small helper in
  each language. The presenter shows only the current variant's events and renders them as text,
  never as HTML.
- **Content:** `content/<category>/<vulnerability>/<variant>.md` holds the five steps. Commands sit
  in fenced blocks tagged with where they go (`victim`, `attacker-terminal`, `attacker-web`), so
  the copy and "send to terminal" buttons know their target. The content is trusted, repo-only text.
- **Reset:** per variant (reseed its data), per system (restart its container), or everything. The
  presenter app asks the resetter, and the resetter accepts nothing else.

## Testing

- **Unit and HTTP tests** (`node --test`) for the presenter app: content parsing, the copy-target
  tags, trace rendering escapes everything, Reset only names labelled containers, security headers.
- **Variant tests against the running stack** (Compose in CI): for every variant, the attack
  succeeds on Vulnerable, the bypass succeeds on Naive (and the plain attack fails there), and both
  fail on Fixed. Attacks run from the attacker container where that's how the demo does it
  (reverse shell, sqlmap, hydra).
- **Where they run:** fast tests on every push. The full-stack variant, browser and containment
  tests run locally and in a manual or nightly CI job, because building the whole stack on every push
  would cost a lot of CI time.
- **Browser tests** (Playwright, a dev dependency) for what only happens in a browser: XSS (all
  three kinds), CSRF, clickjacking, CSP, `localStorage`, and the panes, switch, copy buttons and
  keyboard shortcuts.
- **Containment tests:** targets can't reach the internet or the host, published ports listen only on
  `127.0.0.1`, target root file systems are read-only, and the resetter refuses anything but a restart.

## Repo rules this adds

- Code under `targets/**` in `vulnerable` and `naive` mode is **vulnerable on purpose**. Each such
  file or function is marked `VULNERABLE ON PURPOSE: <category> <variant>`, each vulnerable line
  carries a `nosemgrep` comment with its reason (the folder isn't excluded, so `fixed` code stays
  scanned), and `.claude-standards` records the waivers. Reviews don't "fix" it.
- The presenter app (`presenter/**`) follows the standards normally.
- Deliberately outdated dependencies of the targets (old jQuery, lodash, Log4j, `node-serialize`)
  get Dependabot ignore rules and recorded `npm audit`/`claude-audit` waivers, so security tooling
  stays meaningful for the presenter app. The repo was private until the owner made it public on GitHub on
  2026-12-17.
- SECURITY.md's threat model: the only supported deployment is the Compose stack on a single-user
  machine, published on loopback. The intentional vulnerabilities aren't security bugs. Anything that
  lets an attack escape (the internet, the host, the Docker socket, a non-loopback port, the
  presenter app) is.

## Build order and versions

Each finished category is a minor 0.x release, presentable on its own. **1.0 is all ten.**

1. **Foundation (0.2):** Compose stack with networks and containment, presenter app with the Birch
   Paper look, icons and home page, Nordvik skeleton (shop, portal, intranet with seed data),
   attacker box with web terminal, trace, copy and send-to-terminal, three-way switch, Reset and
   resetter, test harness for all three tiers, one variant to prove the pipeline.
2. A03 Injection · 3. A01 · 4. A07 · 5. A10 · 6. A02 · 7. A05 · 8. A06 · 9. A08 · 10. A04 · 11. A09.
3. **1.0:** projector mode polish, responsive and accessibility review, screenshots, README.

## Approaches considered

- **Presenter app:** Express with server-rendered pages and a small TypeScript client (chosen), over
  a React SPA (build pipeline, more dependencies) and plain `node:http` (hand-rolled everything).
- **Containers:** a fixed Compose stack (chosen) over a container per demo and one big container,
  for the reasons above.
- **Look:** Birch Paper (chosen) over Fjord Night (Låda dark glass) and Polar Contrast (flat black).

## Decided in conversation

Teaching and presenting for developers, everything in Docker, all ten categories at full depth in
1.0, many variants per vulnerability (including real reverse shells), realism above all, copy
buttons on every step, five-step stories, the three-way switch, Victim and Attacker side by side,
one fictional Nordic company, the Birch Paper look with custom graphics and icons, the fixed Compose
stack, automated victims (headless browser + mailbox) where an attack needs a second person, English
only.

## Builder's calls (marked as such)

The name "Nordvik" (my call, a placeholder), the variant catalogue's details (my starting list),
"send to terminal" in addition to copy (my call), light default with a Låda dark variant (my call),
mixed stacks per target where realism needs them (my call), Node ≥ 24 and CI on Node 24 (my call),
per-line `nosemgrep` (my call), `pwa=no` (my call), arm64-first with x86 builds (my call),
Compose profiles per category (my call), Chromium as the supported browser (my call), full-stack
tests nightly/manual rather than per push (my call), network capabilities for the attacker box only
(my call), private repo by default (the owner's standing rule; made public on 2026-12-17), the version plan (my call), the font choice, the
web-terminal component, the trace transport, the pane origin scheme (within the constraint above),
and the exact payloads.
