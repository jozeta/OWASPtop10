# Demo polish implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every existing lesson of A01, A03, A07 and A10 (48 lessons) is realistic, simple to follow
and easy to see: its landing moment shows in the Victim pane or the trace strip, its Demo fits about
10 fences and 12 minutes, and the lab's tells and bugs are gone.

**Architecture:**
- **Bugs and lab tells first (Tasks 1–2):** lesson-text bugs, then the attacker box's tells.
- **Shared infrastructure (Tasks 3–9), built once and used by every category task:**
  - a Demo budget check and a fence-by-content test helper (Task 3);
  - the attacker box's sign-in helpers `portal-login` and `jar-cookie` (Task 4);
  - the collector page `phish/use-cookie/<mode>` that replays a stolen or forged cookie in the
    Victim pane, built for A02 to reuse (Task 5);
  - trace lines that show the server side: sender, destination address and network, redirect chain,
    elapsed time; a "server-side request" badge; elapsed time on the intranet's `shell` event (Task 6);
  - Fjordpost Mail in the Victim pane on a new published `MAIL_PORT` (Task 7, owner-approved);
  - the collector's out-of-band callbacks page `loot/oob/<mode>` in the Victim pane (Task 8,
    owner-approved);
  - images in the lesson renderer (self-hosted SVG only) and the eight A10 network diagrams (Task 9).
- **One task per category rewrites its lessons (Tasks 10–13):** A03, A01, A07, A10, each lesson to the
  review's cuts and the new landings, with its stack tests and browser rows.
- **Task 14:** docs, standards, screenshots, the projector-layout re-check, the whole suite.
- Only two containment or framing changes, both owner-approved: Tasks 7 and 8. Nothing else widens.

**Tech Stack:** Express 5 on Node 24 (presenter, portal, mail, fetcher; TypeScript run natively,
erasable syntax only), PHP 8 (intranet), Python 3 (collector, attacker tools, run with `python3 -I`),
bash (attacker helpers), nginx (gateway), `marked` (lesson renderer), `node:test` unit, containment and
stack tests, Playwright browser tests.

**Spec:** the demo review approved by the owner ("go with your recommendations"):
`.superpowers/demo-review/summary.md` (items 1, 2, 3, 5, 6) and the per-set reviews `a03.md`, `a01.md`,
`a07.md`, `a10.md` in the same folder; the main design
[docs/superpowers/specs/2026-11-27-owasptop10-design.md](../specs/2026-11-27-owasptop10-design.md);
CLAUDE.md and SECURITY.md (containment and framing rules). Model plan for style:
[2026-11-29-a10-ssrf.md](2026-11-29-a10-ssrf.md). A02 is a separate plan
([2026-11-29-a02-crypto.md](2026-11-29-a02-crypto.md)); this plan builds only what both need (Tasks 4
and 5) and leaves A02's lessons and summary item 4 to it.

---

## Global Constraints

**Owner rulings (fixed for this plan)**

- **D1. Mailbox in the Victim pane.** A published `127.0.0.1:${MAIL_PORT:-8092}` on the gateway, with
  the usual `Host: 127.0.0.1:<port>` and `Sec-Fetch-Site: cross-site` refusals, `deny` for `nordvik` and
  `control` sources, `frame-ancestors $presenter_origin` on every answer, a `frame-src` entry for the mail
  origin in the presenter, and `proxy_pass http://10.68.0.15:8025` (a literal address). Nothing else.
- **D2. Blind SSRF proof in the Victim pane.** One more collector path under the framing exception:
  exactly `/loot/oob/(vulnerable|naive|fixed)`, framed by the presenter only. The presenter's `frame-src`
  gains `${collector}/loot/oob/`. `/oob/` stays the callback route on both listeners and is never framed:
  the view uses its own prefix so that the public listener (`198.51.100.20`) never serves it and no
  callback answer gets the exception.
- **D3. No version bump.** Changes go under "Unreleased" in CHANGELOG.md; numbering waits for the owner
  (four A03 lessons are paused).

**Controller rulings (decided by this plan; one line of reason each)**

- **R1. The Demo budget**, enforced by `test/unit/demo-budget.test.ts` (Task 3): per lesson,
  `distinct ≤ 10` and `total ≤ 18`. `total` counts every fence in the Demo step; `distinct` counts fence
  texts after replacing each whole word `vulnerable|naive|fixed` with `MODE` (so the same sign-in in three
  modes counts once). 18 fences at about 40 s each is the 12-minute budget.
- **R2. The landing is a page or a trace line, never a grep.** A `grep -o 'Welcome back…'` stays only
  when the terminal is the point (hydra, ffuf, sqlmap, a port sweep, a cracked password); otherwise the
  lesson ends on a `victim-link`, a `victim` sign-in, `phish/use-cookie`, the mailbox or `loot/oob`.
- **R3. Cookies in the Victim pane go through one page, `phish/use-cookie/<mode>`** (Task 5). It stands
  in for "the attacker's own browser", and the lesson says so in one line. Cookie names are an allowlist
  (`nordvik_portal_session`, `nordvik_portal_remember`, `nordvik_portal_pending`, `nordvik_prefs` → portal;
  `nordvik_session`, `nordvik_club` → shop; `NORDVIK_SSO` → intranet), the `Path` must be the mode's own,
  exactly as the target set it: `/v/<variant>/<mode>`, or `/v/<variant>/<mode>/` followed by
  `[a-z0-9/-]{0,64}` (the Club's cookie is on `…/<mode>/club`); at most 4 cookies, values
  `[A-Za-z0-9._~+/=%-]{1,1024}`.
- **R4. Not done, with reasons (recorded in `docs/backlog.md` in Task 14):**
  - mass-assignment keeps Naive's `ROLE` bypass: its lesson (order 70) is not next to vertical-admin-api's
    `/api/Admin/` (order 40), so two case tricks never run back to back;
  - path-traversal-filter keeps its Naive code: the double encoding is motivated in the Demo by a visible
    runbook link whose name has a space (`%2520`), instead of a new Naive;
  - csrf-auto-post keeps one settings row for all modes: the reset cost is said once at the top;
  - session-id-in-url's "leak" story (a support chat) needs a new portal feature: its Demo keeps the
    planted sid, and What names the real leaks (history, logs, shared links) in one sentence;
  - boolean-blind keeps Naive's code; only the payload and the shown SQL change (Task 10).
- **R5. Stack tests pick fences by content, never by index** (`demoFence`, Task 3), because every
  category task reorders and deletes fences.
- **R6. Realistic demo passwords where the room sees them.** Mailbox passwords and Henrik's intranet
  password are typed in the Victim pane after Task 7 and Task 12, so they read like real ones (exact
  values in those tasks), each with `secret-scan:allow`, and none is in any wordlist.

**Repo rules every task keeps** (CLAUDE.md)

- `attacker-terminal` fences are one line (Send refuses line breaks). A fence's text must be valid under
  every mode after `followMode` (`presenter/shared/attacker-web.ts`); Task 3's budget test checks that.
- One cookie jar per mode (`~/vulnerable.jar`, `~/naive.jar`, `~/fixed.jar`; a second person
  `~/erik-<mode>.jar`), made by `portal-login` (Task 4). A cookie's `Path` is the only separation between
  modes.
- **No fake demos:** each lesson keeps its stack tests: the attack succeeds on Vulnerable, the bypass on
  Naive (the plain attack fails there), both fail on Fixed. A cut fence's coverage moves into the stack
  test as an HTTP request; it is never just deleted. Write the failing test or row first.
- Browser rows assert each new landing (the page text, the address, the trace line) and that no page
  along the way scrolls at 1280×800 and 1920×950.
- `test/unit/lesson-quotes.test.ts` stays green: every `ts` or `php` fence line appears byte for byte in
  the variant's source. Run it after every lesson change and after every change to a mode file.
- Vulnerable and Naive code stays vulnerable; every new or touched vulnerable line keeps its
  `VULNERABLE ON PURPOSE` header and `nosemgrep` comment. The presenter stays non-vulnerable: trace text is
  rendered with `textContent`, server pages with the `html` tag, no inline scripts, no third-party requests.
- **The stack lock:** `mkdir .superpowers/sdd/demo-polish/stack.lock` with your name in `owner` before
  any stack or browser run; `rm -rf` it after; never run while it exists. Stack tests one at a time; close
  presenter tabs first (the shared tmux pane).
- The working tree holds another session's uncommitted changes (`SECURITY.md`,
  `targets/portal/src/server.ts`, `targets/portal/src/listen.ts`, the containment tests, `portal-listen`
  test). `git status` before every commit and stage only this task's files by name.
- Commit messages name the change; no AI attribution anywhere.

**The projector layout (being built in the presenter now)**

The presenter is getting a projector mode: a fixed top bar, a fixed right column (the panes) and a
scrolling left column (the lesson). It affects this plan in three places:
- the fit rows measure scrolling inside the Victim frame, so they follow whatever frame size the layout
  gives; a narrower or shorter right column can make a page that fits today scroll. The pages this plan
  grows or adds (the logo page's taller `pre` in Task 13, the mailbox in Task 7, `loot/oob` in Task 8)
  are designed for the smaller of the two frames;
- the lesson column scrolls on its own, so Demo length no longer pushes the panes, but R1 still holds
  for live time;
- Task 14 re-runs every fit row under the projector layout once it is merged (in both layouts if it is a
  setting), and fixes any page that then scrolls.

---

## Review Focus

1. **A stale or foreign cookie replayed into the wrong lesson.** The presenter stashes for Vulnerable and
   opens `phish/use-cookie` in Naive, or an old stash from another lesson is still there.
   - Owner: Task 5. Tests: "a stash is per mode: opening naive after stashing vulnerable answers
     Nothing to replay"; "a stash older than 15 minutes is gone"; "a new stash for a mode replaces the old
     one"; "a cookie whose Path is another mode's is refused".
2. **A rewritten fence that breaks in another mode.** A fence copied into one mode's part reads wrongly
   after `followMode`, grows past a limit, or names another mode's jar.
   - Owner: Task 3. The budget test also renders each fence under every mode and checks it is one line
     and passes the parser's checks; each category task's browser rows play the Naive and Fixed fences.
3. **A stack test that silently tests the wrong fence.** Index-based picks shift when fences are cut.
   - Owner: Task 3 (`demoFence` throws on zero or several matches); each category task replaces every
     index-based `demoFences(...)[n]` in its stack files.
4. **A framing exception wider than approved.** nginx normalisation, a regex without anchors, or a
   redirect turns `/loot/oob/vulnerable` into a frame of the Loot page or the log.
   - Owner: Task 8. Gateway tests: `/loot/oob/vulnerable` frames for the presenter only; `/loot/`,
     `/loot/oob/`, `/loot/oob/other`, `/loot/oob/vulnerable/`, `/loot/oob/vulnerable/x`,
     `/LOOT/oob/vulnerable`, `/loot/oob/%2e%2e/log.txt`, `/loot/oob/vulnerable/../../log.txt`, `/`,
     `/log.txt` all carry `frame-ancestors 'none'`; the public listener answers 404 on `/loot/oob/vulnerable`.
5. **The mailbox port as a way in.** A browser page on another `127.0.0.1` port posts mail through the
   gateway, logs the presenter's browser in or out, or a target reads the mail cookie.
   - Owner: Task 7. Tests: `POST /api/messages` through 8092 is 403; `POST /login` with a foreign
     `Origin` is 403; the mail cookie is `HttpOnly`; 8092 refuses another Host, `Sec-Fetch-Site:
     cross-site` and `nordvik` sources.

---

### Task 1: Lesson-text bugs

**Files:**
- Modify: `content/A01/privilege-escalation/horizontal.md`, `content/A03/sql-injection/boolean-blind.md`,
  `content/A03/sql-injection/sqlmap.md`, `content/A03/nosql-injection/login-bypass.md`, `README.md:55`.
- Test: `test/stack/a01-horizontal-password.test.ts`, `test/stack/a03-nosqli-login-bypass.test.ts`,
  `test/unit/content-load.test.ts`.

**Interfaces:**
- Produces: nothing later tasks call. Task 11 rewrites horizontal-password's Demo again on top of this.

- [ ] **Step 1: Failing tests.**
  - `content-load.test.ts`: "no live lesson points to a paused lesson": no live lesson contains a
    paused id (`PAUSED = ["sqli-time-blind", "sqli-stacked-rce", "ssti-twig", "cmdi-reverse-shell"]`,
    the ids `docs/backlog.md` lists), `time-blind lesson`, or `which is the next lesson`.
  - `a01-horizontal-password.test.ts`: "fixed: the lesson's Fixed fences change Anna's own password, and
    the lesson resets afterwards" — runs the three new Fixed `attacker-terminal` fences (by content, plain
    `filter` + `includes` until Task 3 lands `demoFence`), asserts "Enter your current password." then
    "Your password has been changed.", asserts Erik still signs in with his seeded password, and asserts
    the Fixed part's last paragraph contains "Reset the customer portal".
  - `a03-nosqli-login-bypass.test.ts`: "the two other operator bodies are fences, and each signs in":
    the Demo has `attacker-terminal` fences containing `"$gt":""` and `"$regex"` (the two bodies now in
    prose), and each, run in the attacker box, prints the member page's welcome line.
- [ ] **Step 2:** `node --test test/unit/content-load.test.ts` → FAIL; take the stack lock;
  `node --test test/stack/a01-horizontal-password.test.ts test/stack/a03-nosqli-login-bypass.test.ts` → FAIL.
- [ ] **Step 3: Fix the text.**
  - horizontal-password Fixed: three one-line fences (sign-in to `~/fixed.jar`; the request without
    `current`; the request with Anna's `current=midsommar-pole-7`), the existing explanation, then
    "Reset the customer portal to put Anna's password back: the next lessons sign in with it."
  - boolean-blind Fix, last paragraph: "which is the next lesson" → "which a later lesson does by hand".
  - sqlmap: "(the slow time-based tests are what the time-blind lesson does by hand)" → "(the slow
    time-based tests would add minutes and find nothing new here)".
  - nosqli: the sentence "Two more bodies to try…" becomes two one-line `attacker-terminal` fences, each
    the existing first command with that body.
  - README line 55: caption "The customer portal's back office, where the A01, A07 and A10 lessons land."
- [ ] **Step 4:** the same commands → PASS; `npm run check` → PASS; release the lock.
- [ ] **Step 5: Commit** "Lessons: reset after horizontal-password's Fixed, no references to paused
  lessons, nosqli's bodies as fences, current portal caption".

### Task 2: Attacker box tells: the Kali banner and the CSRF pages' source

**Files:**
- Modify: `attacker/entrypoint.sh` (`.hushlogin`), `attacker/collector.py` (`render`),
  `attacker/pages/csrf-{einvoice,einvoice-quiet,refund,refund-json,sharing,sharing-notoken}.html`,
  `content/A01/csrf/{get-action,auto-submit,unchecked-token}.md`.
- Test: `test/stack/attacker.test.ts`, `test/unit/attacker-pages.test.ts`, `test/stack/collector.test.ts`,
  the three `test/stack/a01-csrf-*.test.ts`.

**Interfaces:**
- Produces: `render()` strips every `<!-- secret-scan:allow -->` comment; each page's attack element
  spans its own lines (one attribute per line); the lessons show the page's source with
  `curl -s http://10.68.0.20:8000/csrf/<page>/<mode> | grep -A6 '<form\|<img'` (exact pattern per page,
  chosen so the whole element and nothing else prints).

- [ ] **Step 1: Failing tests.**
  - `attacker.test.ts`: "a new shell prints no Kali banner": start a fresh tmux window, capture the pane,
    assert it contains no `Message from Kali developers` and no `hushlogin`.
  - `attacker-pages.test.ts` (unit, render with the collector's constants as in the existing compare
    test): "a rendered page has no placeholder and no scan marker": no `{{`, no `secret-scan`; "each
    page's attack element is on lines of its own": the line holding `<img` or `<form` holds nothing else.
  - `collector.test.ts`: "the attacker sees the rendered page": `GET /csrf/einvoice/vulnerable` from the
    attacker box contains `http://127.0.0.1:8082/v/csrf-get/vulnerable/account/einvoice` and no `{{`.
  - Each CSRF stack test: "the lesson's source fence prints the attack element": run the new fence, the
    output contains the element's key attribute (`email=billing@nordvik-outlet.example`, `enctype="text/plain"`
    and the `{"iban":` name, `name="csrf"`) and no `{{portal}}`.
- [ ] **Step 2:** run them → FAIL.
- [ ] **Step 3: Implement.** `entrypoint.sh` runs `touch "$HOME/.hushlogin"` before `tmux new-session`
  (home is a tmpfs, so the image can't ship it). `render()` removes `<!--\s*secret-scan:allow\s*-->` after
  the replacements. Re-flow the six pages. Replace `cat /opt/pages/…` and the `diff` fence with the
  curl fences (the `diff` becomes `diff <(curl -s …/csrf/sharing/vulnerable) <(curl -s …/csrf/sharing-notoken/vulnerable)`,
  which now prints one `<input name="csrf" …>` line).
- [ ] **Step 4:** `docker compose up -d --build --wait attacker`; the tests → PASS; `npm run check`.
- [ ] **Step 5: Commit** "Attacker box: no login banner; the CSRF pages read cleanly in the terminal".

### Task 3: The Demo budget and fences picked by content

**Files:**
- Create: `test/unit/demo-budget.test.ts`, `test/unit/demo-budget.ts` (the counting function).
- Modify: `test/stack/helpers.ts` (`demoFence`).

**Interfaces:**
- Produces:
  - `demoBudget(markdown: string, file: string): { total: number; distinct: number }` (R1's counting),
    in `test/unit/demo-budget.ts`;
  - `OVER_BUDGET: ReadonlySet<string>` in the test: the variant ids over budget today (computed once
    when writing the test). Each category task removes its ids; Task 14 deletes the constant;
  - `demoFence(lesson: string, where: string, match: RegExp | string): Promise<string>` in
    `test/stack/helpers.ts`: the one Demo fence of that kind whose text matches; throws when none or
    several match (message names the lesson and the pattern).

- [ ] **Step 1: Write the tests.**
  - "a lesson within budget is not listed as over budget" and "every lesson not listed is within budget
    (distinct ≤ 10, total ≤ 18)": the ratchet, so a listed lesson that got shorter fails until it is
    unlisted;
  - "every fence is valid in every mode": for each Demo fence and each of the lesson's modes, the text
    after `followMode(text, collectorHost, mode)` is one line and passes the parser's fence checks (reuse
    `parseVariant` on a copy of the lesson with that fence's text substituted, or the fence validators it
    calls);
  - `demoBudget` unit cases: three identical sign-ins differing only in the mode word count `distinct` 1,
    `total` 3; a `victim` fence counts like any other.
- [ ] **Step 2:** `node --test test/unit/demo-budget.test.ts` → PASS with `OVER_BUDGET` filled (the
  ratchet test is the guard; confirm it fails when one listed id is removed).
- [ ] **Step 3:** add `demoFence`; `npm run typecheck`.
- [ ] **Step 4: Commit** "Tests: a Demo budget per lesson and stack fences picked by content".

### Task 4: Sign-in helpers on the attacker box

**Files:**
- Create: `attacker/tools/portal-login` (bash), `attacker/tools/jar-cookie` (bash).
- Modify: `attacker/Dockerfile` (`ENV PATH=/opt/tools:$PATH`; the tools keep `0555`).
- Test: `test/stack/attacker.test.ts`.

**Interfaces:**
- Produces (A01, A07, A10 and A02 lessons use them):
  - `portal-login <variant>/<mode> <customer> <secret> [--jar <file>]`: POSTs the form fields
    `customer` and `secret` to `${PORTAL_URL:-http://portal:3000}/v/<variant>/<mode>/login` (the address
    the A01 fences use today; confirm the A07 and A10 fences' portal address reaches the same listener and
    use one), with `-b <jar> -c <jar>` (default jar `~/<mode>.jar`), and prints exactly one line:
    `<customer>: <status> -> <path of Location>  (~/<jar name>: <cookie names, comma-separated>)`, for
    example `anna.berg: 303 -> /v/mass-assignment/vulnerable/invoices  (~/vulnerable.jar: nordvik_portal_session)`.
    Exit 0 on a 303, else 1 (and the line says the status). `<variant>/<mode>` must match
    `^[a-z0-9-]{1,64}/(vulnerable|naive|fixed)$`; fields go through `--data-urlencode`.
  - `jar-cookie <jar> [<name>]`: prints `<name>=<value>` for the jar's cookie (default
    `nordvik_portal_session`), reading curl's `#HttpOnly_` lines too; exit 1 when absent. Used as
    `-b "$(jar-cookie ~/vulnerable.jar)"` in ffuf fences.

- [ ] **Step 1: Failing tests** in `attacker.test.ts`: "portal-login signs Anna in and writes the mode's
  jar" (the printed line matches `^anna\.berg: 303 -> /v/idor-invoice-id/vulnerable/invoices  \(~/vulnerable\.jar: nordvik_portal_session\)$`,
  and a curl with that jar opens `invoices`); "a wrong password prints the status and exits 1"; "a variant
  with a slash or an unknown mode is refused before any request"; "jar-cookie prints the HttpOnly session
  cookie"; "the tools are on PATH and read-only".
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** rebuild `attacker`; PASS; `npm run check`.
- [ ] **Step 5: Commit** "Attacker box: portal-login and jar-cookie, one line per sign-in".

### Task 5: `phish/use-cookie/<mode>`: a stolen cookie in the Victim pane

**Files:**
- Create: `attacker/tools/use-cookie` (Python, run as `python3 -I`), `attacker/tools/loot-cookie` (bash).
- Modify: `attacker/collector.py` (`POST /stash/<mode>`, the `phish/use-cookie` page),
  `packages/trace/src/attacker-pages.ts` (`ATTACKER_PAGES` gains `phish/use-cookie`),
  `docker-compose.yml` (attacker env `SHOP_ORIGIN`, if absent), `SECURITY.md` (the attacker-pages paragraph).
- Test: `test/unit/attacker-pages.test.ts`, `test/unit/attacker-tools.test.ts`,
  `test/stack/collector.test.ts`, `test/stack/attacker-pages.test.ts`, `test/unit/victim-actions.test.ts`.

**Interfaces:**
- Consumes: Task 4's jars.
- Produces:
  - `use-cookie <variant>/<mode> (<jar> | <name>=<value>)… [--only <name>] [--next <path>]`: collects
    the allowlisted cookies (R3) whose path is the mode's, from jars (curl format, `#HttpOnly_` lines
    included) or literal pairs (A02's sniffed cookie; a literal gets `--path <path>`, default the path the target's
    `setSessionCookie` uses for that cookie, pinned by a test so a replay overwrites instead of adding a
    second cookie of the same name), and
    POSTs `{"variant","cookies":[{"name","value","path"}],"next"}` to `http://10.68.0.20:8000/stash/<mode>`.
    Prints `ready: open phish/use-cookie in the Victim pane (<names> for /v/<variant>/<mode>/, then <next>)`.
    `--next` is a relative path under the mode, `^[A-Za-z0-9/_.?=&%-]{0,200}$`, not starting with `/`,
    no `//`, no `..`; default empty (the mode's entry).
  - `loot-cookie <name>`: the last value of `<name>` the collector logged (`/c?…` lines), printed as
    `<name>=<value>`; exit 1 when none. For xss-cookie-theft:
    `use-cookie xss-cookie-theft/vulnerable "$(loot-cookie nordvik_session)" --next admin`.
  - Collector:
    - `POST /stash/<mode>` only from the collector's own address (`COLLECTOR_BIND`; the attacker box's
      own connection), 403 from anything else, and never on the public listener (404 there); body ≤ 4 KB
      JSON validated against R3; 400 with a one-line reason otherwise; one stash per mode, replacing the
      last; a stash expires after 15 minutes;
    - `GET /phish/use-cookie/<mode>` (a `redirect` page in `PAGES`, variant `None`): no stash (or
      expired) → 404 text "Nothing to replay for this mode yet."; else a 303 with one `Set-Cookie` per
      cookie (`<name>=<value>; Path=<path>; HttpOnly; SameSite=Lax`) and `Location:
      <target origin>/v/<variant>/<mode>/<next>` (target from the cookie names; mixed targets are refused at
      stash time); logs `use-cookie: <names> for /v/<variant>/<mode>/`.
  - `phish/use-cookie` is in no victim bot family (`pagesMatching("phish/portal-sid")`, `phish/sso` and
    `pagesOfKind("csrf")` must not take it).

- [ ] **Step 1: Failing tests.**
  - unit `attacker-pages.test.ts`: the collector's `PAGES` and `ATTACKER_PAGES` still match;
    `victim-actions.test.ts`: no bot action's path pattern matches `phish/use-cookie`.
  - unit `attacker-tools.test.ts` (use-cookie with `--dry-run` printing the JSON it would send): reads
    a curl jar with `#HttpOnly_` lines; keeps only allowlisted names on the mode's path; `--only` keeps
    one; refuses `--next /x`, `--next a//b`, `--next ../x`; refuses cookies of two targets; a literal pair
    gets the mode's path.
  - stack `collector.test.ts`: "stash is accepted from the attacker box and refused from the portal and
    from the gateway's port"; "the public listener answers 404 on /stash and /phish/use-cookie";
    "use-cookie answers 303 with the cookies on the mode's path and the target's page"; Review Focus 1's
    four tests; "a value with a semicolon or a CR is refused".
  - stack `attacker-pages.test.ts`: "a portal session replayed by use-cookie opens the portal as that
    customer": `portal-login idor-invoice-id/vulnerable erik.lund <erik's seeded secret>`, `use-cookie
    idor-invoice-id/vulnerable ~/vulnerable.jar --next invoices`, then `GET` the page through 8091 with
    `Host: 127.0.0.1:8091`, follow the 303 to 8082 with the set cookie: "My invoices" for Erik.
  - browser `variant.spec.ts`: "Open in Victim on phish/use-cookie lands on the target page as the
    stashed customer, and the address bar shows the target URL" (a lesson fixture or the first lesson
    that uses it; the address bar follows only under the lesson's own `/v/<variant>/<mode>/`).
- [ ] **Step 2:** FAIL. **Step 3:** implement. SECURITY.md: the attacker-pages paragraph gains
  use-cookie (cookies the attacker box stole from the lab's own targets, set on one mode's path in the
  presenter's browser; the same port-agnostic cookie mechanism as the fixation pages; stash only from the
  attacker box itself).
- [ ] **Step 4:** rebuild `attacker`; PASS; `npm run check`; the browser test with the lock.
- [ ] **Step 5: Commit** "Collector: use-cookie replays a stolen cookie in the Victim pane".

### Task 6: Trace lines that show the server side

**Files:**
- Create: `targets/fetcher/src/trace-line.ts`, `test/unit/fetcher-trace-line.test.ts`.
- Modify: `targets/fetcher/src/curl.ts` (`WRITE_OUT`, `parseWriteOut`, `CurlResult`),
  `targets/fetcher/src/safe-fetch.ts` (its two `fetch` lines), every `targets/fetcher/src/variants/*/{vulnerable,naive}.ts`
  that builds a `fetch` line (ten files today, see `grep -l 'kind: "fetch"'`), `presenter/client/trace-panel.ts`,
  `presenter/public/css/app.css`, `targets/intranet/src/trace.php`,
  `targets/intranet/src/variants/cmdi-{append,blind}/{vulnerable,naive,fixed}.php`.
- Test: `test/unit/fetcher-curl.test.ts`, `test/unit/fetcher-safe-fetch.test.ts`, the A10 stack tests that
  assert trace lines, `test/stack/a03-cmdi-blind.test.ts`, `test/stack/a03-cmdi-append.test.ts`,
  `test/browser/variant.spec.ts`.

**Interfaces:**
- Produces:
  - `CurlResult` gains `redirects: number` and `effectiveUrl?: string` (`WRITE_OUT` adds
    `\t%{num_redirects}\t%{url_effective}`; `parseWriteOut` returns them);
  - `networkOf(ip: string): "backend" | "imds" | "internet" | "the worker itself" | undefined`
    (`10.69.0.0/24`, `169.254.169.0/24`, `198.51.100.0/24`, `127.0.0.0/8`);
  - `curlLine(method: string, url: string, r: CurlResult, opts?: { carrying?: string }): TraceLine` and
    `pinnedLine(method: string, url: string, address: string, outcome: string): TraceLine`. Exact text
    (the unit test pins each):
    - `fetch worker → 10.69.0.20:80 (backend): curl GET http://admin.nordvik.internal/ → 200 text/html, 2.1 KB, 4 ms`
    - `fetch worker → 169.254.169.254:80 (imds): curl GET http://www.fjallgear.example/out?url=… → 1 redirect → http://169.254.169.254/latest/meta-data/ → 200 text/plain, 87 bytes, 12 ms`
    - `fetch worker → 198.51.100.20:8000 (internet): curl GET http://198.51.100.20:8000/oob/vulnerable/NV-2026-0042.pdf with the Ledgerly API key → 200 unknown type, 0 bytes, 9 ms`
    - `fetch worker → 10.69.0.21:6379 (backend): curl POST gopher://cache.nordvik.internal:6379/_… → no HTTP status, 41 bytes, 3 ms`
    - `fetch worker (its own files): curl GET file:///etc/passwd → 1.2 KB, 2 ms`
    - `fetch worker: curl POST http://10.69.0.21:6380/ → could not connect, 3 ms` (no address: none connected)
    - `fetch worker → 198.51.100.80:80 (internet): pinned GET http://www.fjallgear.example/forum/winter-boots → 200, 2.1 KB`
    URLs keep the existing `show()` shortening; sizes use safe-fetch's existing `size()`.
  - Trace panel: a row with `kind === "fetch"` gets `<span class="trace-badge">server-side request</span>`
    between the mode and the detail (built with `textContent`); other kinds are unchanged.
  - `nordvik_trace_finished(string $variant, string $mode, float $started, int $status): void` in
    `trace.php`, posting kind `shell` with `finished after 3.0 s (exit status 0)` (`%.1f`). Called right
    after `exec()`/`proc_close()` in every cmdi-append and cmdi-blind mode that runs a process, so the Fix
    diff does not show it.

- [ ] **Step 1: Failing tests.** `fetcher-trace-line.test.ts` (each line above; `networkOf` on each
  range and on `10.68.0.12` → undefined); `fetcher-curl.test.ts`: "the write-out carries redirects and
  the effective URL, and a body cannot forge them"; stack: `a10-ssrf-redirect.test.ts` "naive: the
  trace shows the hop to 169.254.169.254 (imds)", `a10-ssrf-link-preview.test.ts` "vulnerable: the trace
  names 10.69.0.20:80 (backend)", `a03-cmdi-blind.test.ts` "vulnerable: a sleep payload's trace says
  finished after 3.x s", `a03-cmdi-append.test.ts` "every mode posts a finished line"; browser
  `variant.spec.ts`: "a fetch row shows the server-side request badge, a sql row does not" (post the
  events the way `traceCursor` posts its notes).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implement.** Replace each mode file's inline template with `curlLine(...)`; then run
  `node --test test/unit/lesson-quotes.test.ts`: if a lesson quotes one of the removed template lines,
  quote the new `curlLine` call in that lesson instead (the line must stay the mode's own).
- [ ] **Step 4:** `npm run check`; rebuild `fetcher`, `portal`, `intranet`, `presenter`; the stack files
  above and the browser test → PASS.
- [ ] **Step 5: Commit** "Trace: who sent a server-side request, to which address and network, through
  which redirects, and how long a shell command took".

### Task 7: Fjordpost Mail in the Victim pane (D1)

**Files:**
- Create: `packages/trace/src/mailboxes.ts` (`MAILBOX_ADDRESSES`), `mail/src/public/frame.js`
  (the portal's contract: posts its address to `data-presenter-origin`).
- Modify: `docker-compose.yml` (gateway port `127.0.0.1:${MAIL_PORT:-8092}:8092`; presenter env
  `MAIL_PORT`; mail env `PRESENTER_ORIGIN`, `MAIL_PUBLIC_ORIGIN=http://127.0.0.1:${MAIL_PORT:-8092}`),
  `gateway/nginx.conf` (server 8092), `mail/src/server.ts`, `mail/src/views.ts`, `mail/src/mailboxes.ts`
  (passwords, R6), `presenter/src/config.ts` (`origins.mail`), `presenter/src/security.ts` (`frame-src`),
  `presenter/src/content/parse.ts` and `render.ts` (fence `victim-mail`), `presenter/client/victim-link.ts`
  and `victim-address.ts`, `.env.example` (`MAIL_PORT=8092`), `.github/workflows/stack.yml` (if it lists
  ports), `SECURITY.md`, `CLAUDE.md` (network layout, the fence list).
- Test: `test/containment/compose-config.test.ts`, `test/stack/gateway.test.ts`,
  `test/stack/containment-runtime.test.ts`, `test/stack/mail.test.ts`, `test/unit/mail-store.test.ts`,
  `test/unit/content-parse.test.ts`, `test/unit/content-render.test.ts`,
  `test/unit/presenter-security.test.ts`, `test/unit/presenter-config.test.ts`,
  `test/unit/victim-address.test.ts`, `test/browser/variant.spec.ts`, `test/browser/firefox.spec.ts`.

**Interfaces:**
- Produces:
  - fence `victim-mail`: one line, exactly one of `MAILBOX_ADDRESSES` (the five `@nordvik.example`
    addresses; `mail/src/mailboxes.ts` keys must equal it, unit-tested). It gets "Open in Victim", which
    loads `${origins.mail}/login?address=<encoded address>`, and Copy. Demo step, top level, like
    `victim-link`.
  - mail: `GET /login?address=A` when the session's mailbox is `A` → 303 `./`; pages carry
    `<html data-presenter-origin>` and load `/static/frame.js`; CSP `default-src 'none'; script-src 'self';
    style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors <PRESENTER_ORIGIN>`; `POST
    /login` and `POST /logout` refuse (403) a request whose `Origin` is present and is not
    `MAIL_PUBLIC_ORIGIN`; the sign-in form keeps QUIET inputs and the masked text password; light only;
    the inbox fits the Victim pane at both sizes with 10 messages.
  - mailbox passwords (R6): admin `postmaster-Fjord-19`, erik `kanelbulle-88`, anna `lingon-sylt-12`,
    sofia `skargard-sol-3`, lars `hamnkrog-41` (each `secret-scan:allow`; none in any wordlist,
    `a07-wordlists.test.ts` asserts it). A07 lessons' fences that read mail with these change in Task 12.
  - the Victim address bar accepts a frame's address message from the mail origin for any path on it
    (the mail app is not per mode); the "follow back to the target only under `/v/<variant>/<mode>/`" rule
    is unchanged for every other origin.

- [ ] **Step 1: Failing tests.**
  - static `compose-config.test.ts`: the gateway publishes exactly seven ports, all on `127.0.0.1`,
    `MAIL_PORT` default 8092; nginx's 8092 block has the Host check, the `Sec-Fetch-Site` refusal,
    `deny 10.68.0.0/24` and `deny 10.66.0.0/24`, `add_header Content-Security-Policy "frame-ancestors
    $presenter_origin" always`, and one `proxy_pass http://10.68.0.15:8025` (checked against mail's
    Compose address); mail still has no `ports`, joins `nordvik` only, keeps its hardening.
  - stack `gateway.test.ts`: 8092 answers the sign-in page for `Host: 127.0.0.1:8092`; refuses another
    Host, `Sec-Fetch-Site: cross-site` and a `nordvik` source (from the attacker box through the gateway's
    `nordvik` address); sends `frame-ancestors http://127.0.0.1:8080` on a 200, a 403 and a 404; Review
    Focus 5: `POST /api/messages` through 8092 is 403.
  - stack `mail.test.ts`: a foreign `Origin` on `POST /login` is 403, the mail's own is accepted, no
    `Origin` (the attacker box) is accepted; the cookie is `HttpOnly; SameSite=Lax; Path=/`; `GET
    /login?address=` of the signed-in mailbox redirects to the inbox.
  - unit: `content-parse` ("victim-mail takes exactly a mailbox address, one line, Demo step only"),
    `content-render` (the figure with Open in Victim and Copy), `presenter-security` (`frame-src` lists the
    mail origin, the collector's `/csrf/` and `/phish/` and nothing else of the collector),
    `presenter-config` (`MAIL_PORT` default and validation as the other ports), `victim-address` (mail
    messages accepted from the mail origin only).
  - browser `variant.spec.ts` (Chromium) and `firefox.spec.ts`: "a victim-mail fence opens the mailbox
    in the Victim pane, signs in with a victim fence, the inbox shows a mail the portal sent, the address
    bar shows the mail URL, and the page fits at both sizes".
- [ ] **Step 2:** `npm run test:containment` and the unit tests → FAIL; then the stack and browser files.
- [ ] **Step 3: Implement.** SECURITY.md: the boundaries table and the gateway paragraph list 8092; the
  `mail` paragraph says it is now published for the presenter's browser only, framed by the presenter only,
  that the attacker box still reads it directly, and a Known cost: the mail cookie is a `127.0.0.1` cookie
  sent to every target port (`HttpOnly`, so no XSS lesson reads it). CLAUDE.md: the `edge` line, the mail
  bullet (drop "the presenter shows no mailbox"), the fence list. `docs/backlog.md`: remove "Mail in the
  Victim pane".
- [ ] **Step 4:** `docker compose down && docker compose up -d --build --wait` (a new published port);
  every test above → PASS; `npm run check`.
- [ ] **Step 5: Commit** "Fjordpost Mail in the Victim pane, on its own loopback port, framed by the
  presenter only".

### Task 8: The out-of-band callbacks page `loot/oob/<mode>` (D2)

**Files:**
- Modify: `attacker/collector.py` (the view), `packages/trace/src/attacker-pages.ts` (kind `loot`, page
  `loot/oob`; `ATTACKER_PAGE` becomes `(?:csrf|phish|loot)/…`; `pagesOfKind` accepts `"loot"`),
  `gateway/nginx.conf` (one location), `presenter/src/security.ts` (`frame-src`), `SECURITY.md`, `CLAUDE.md`.
- Test: `test/unit/attacker-pages.test.ts`, `test/stack/collector.test.ts`, `test/stack/gateway.test.ts`,
  `test/containment/compose-config.test.ts`, `test/unit/presenter-security.test.ts`,
  `test/unit/victim-actions.test.ts`, `test/browser/variant.spec.ts`.

**Interfaces:**
- Produces:
  - `attacker-web` fence `loot/oob` → Open in Victim loads `${collector}/loot/oob/<mode>`;
  - the collector's main listener serves `GET /loot/oob/<mode>` (mode from `MODES`, nothing after it):
    a light HTML page titled `Callbacks · <mode>`, a table of the last 20 log lines whose path starts with
    `/oob/<mode>/` (columns Time, Method, Path, From, Authorization, User-Agent; the Authorization cell in
    `<mark>`), parsed from the log with an anchored regex (lines that don't parse are skipped), every value
    HTML-escaped, `<meta http-equiv="refresh" content="3">`, CSP `default-src 'none'; style-src
    'unsafe-inline'` as the Loot page, an empty state "No callbacks for <mode> yet.". It fits the Victim
    pane at both sizes with 20 rows (cells wrap, no horizontal scroll). The public listener answers 404.
  - nginx, after the existing exception, exactly:
    `location ~ ^/loot/oob/(vulnerable|naive|fixed)$ { add_header Content-Security-Policy "frame-ancestors $presenter_origin" always; proxy_pass http://10.68.0.20:8000; }`
  - `frame-src` gains `${config.origins.collector}/loot/oob/`.
  - No victim bot action may open `loot/…`.

- [ ] **Step 1: Failing tests.** Static: the 8091 block has exactly two framing locations, the A01 one
  and the one above, byte for byte. Stack `gateway.test.ts`: Review Focus 4's list. Stack `collector.test.ts`:
  "the view shows a callback of its mode only, with the Authorization value marked"; "a callback whose path
  holds `<script>` is shown as text"; "the public listener has no view". Unit: `attacker-pages` compare,
  `presenter-security` (`frame-src` lists exactly `/csrf/`, `/phish/`, `/loot/oob/` of the collector),
  `victim-actions` (no bot family takes `loot/oob`). Browser: "Open in Victim on loot/oob shows the
  callback the import just sent, and fits".
- [ ] **Step 2:** FAIL. **Step 3:** implement. SECURITY.md's framing-exception paragraph names the
  third path and why it is its own prefix (D2); CLAUDE.md's gateway paragraph and the `attacker-web` list.
- [ ] **Step 4:** rebuild `attacker`, `gateway`, `presenter`; PASS; `npm run check`.
- [ ] **Step 5: Commit** "Collector: the out-of-band callbacks of a mode in the Victim pane".

### Task 9: Images in lessons, and the A10 network diagrams

**Files:**
- Create: `scripts/a10-diagrams.ts` (writes the SVGs), `presenter/public/img/diagrams/a10-<variant>.svg`
  (eight files), `test/unit/a10-diagrams.test.ts`.
- Modify: `presenter/src/content/render.ts` (`image`), `presenter/src/content/parse.ts` (validation),
  `presenter/public/css/app.css` (`.lesson-diagram`), `package.json` (script `diagrams`).
- Test: `test/unit/content-render.test.ts`, `test/unit/content-parse.test.ts`,
  `test/unit/presenter-static.test.ts`.

**Interfaces:**
- Produces:
  - Markdown `![<alt>](/img/diagrams/<name>.svg)` renders
    `<img class="lesson-diagram" src="/img/diagrams/<name>.svg" alt="<alt>" decoding="async">`; the source
    must match `^/img/diagrams/[a-z0-9-]{1,64}\.svg$` and the file must exist; the alt text must be
    non-empty. Anything else makes the presenter refuse to start, naming the lesson and the source.
    `img-src 'self' data:` already allows it: no CSP change.
  - `diagram(variant: string): string` in `scripts/a10-diagrams.ts`, one topology for all eight:
    customer browser → portal (`nordvik`, 10.68.0.12) → fetch worker (10.69.0.10); `backend` box: Nordvik
    Ops 10.69.0.20 (`admin.nordvik.internal`), Redis 10.69.0.21, worker status 127.0.0.1:4001; `imds` box:
    metadata 169.254.169.254; `internet` box: partner 198.51.100.80 (Fjallgear, Ledgerly), attacker
    198.51.100.20. The lesson's path is drawn thick in the accent colour with a label:
    link-preview → Ops; cloud-metadata → metadata; port-scan → the three `backend` hosts with ports;
    blind-callback → attacker; ip-encoding → 127.0.0.1:4001; redirect → Fjallgear `302` → metadata;
    file-read → the worker's own files; gopher-redis → Redis. Fixed light palette on its own light card
    (the class gives it a border and a light background in both presenter themes), text ≥ 14 px at
    the column width, `role="img"` and `<title>`.
- [ ] **Step 1: Failing tests.** `content-render`: the image renders as above, the alt escaped;
  `content-parse`: an `http:` source, `/img/x.svg`, `../`, a `.png`, a missing file and an empty alt are
  each refused; `a10-diagrams.test.ts`: each committed SVG equals `diagram(variant)`, and none contains
  `<script`, `on[a-z]+=`, `href="http`, `xlink:href="http`, `@import`, `url(` other than `url(#…)`,
  `<foreignObject`; `presenter-static`: `/img/diagrams/*.svg` is served as `image/svg+xml` with `nosniff`.
- [ ] **Step 2:** FAIL. **Step 3:** implement; `npm run diagrams` writes the files.
- [ ] **Step 4:** `npm run check` → PASS. (The lessons get their image line in Task 13.)
- [ ] **Step 5: Commit** "Lessons can show self-hosted SVG diagrams; the A10 network, one path per lesson".

---

## Category tasks (10–13): how each lesson is done

For every lesson in a category task, in this order:
1. **Tests first.** Update the browser row(s) to the new landing (page text, address, trace line) and
   the stack tests to the new fences (`demoFence` by content, R5); a cut fence's assertion moves into the
   stack test as an HTTP request (No fake demos). Run them: the new assertions FAIL.
2. **Rewrite the Demo** to the cuts below, keeping the five steps, Why's flawed line, Fix's diff and
   Recap's links. Follow R1, R2 and the repo rules. Remove the id from `OVER_BUDGET`.
3. **Change target code only where the lesson needs it** (listed per lesson), keeping vulnerable lines
   marked and Fixed scanned.
4. `node --test test/unit/lesson-quotes.test.ts test/unit/demo-budget.test.ts test/unit/content-load.test.ts`;
   with the lock, the lesson's stack file and its browser rows → PASS.
5. Commit per lesson group named in the task ("A03 SQL injection lessons: …").

### Task 10: A03 Injection (16 lessons)

**Files:** `content/A03/**`; `targets/shop/src/variants/xss-*/…` only where the defacement text lives in
code (grep first); `test/stack/a03-*.test.ts`; `test/browser/a03-injection.spec.ts`, `a03-xss.spec.ts`.

**Interfaces:** Consumes Task 5 (`use-cookie`, `loot-cookie`), Task 6 (cmdi elapsed lines).

| lesson | change | new landing the tests assert |
|---|---|---|
| sqli-auth-bypass | step 2's two curls marked "(optional)" in prose | unchanged |
| sqli-error-based | the two curls and the halves-by-hand go; a second `victim` fence with `substring(password_hash, 26)` | the Track order error box shows the hash's second half (browser), stack asserts it is the seeded hash's tail |
| sqli-union-enumeration | drop the `schema_name` fence and the regex curl | unchanged (the dump table) |
| sqli-boolean-blind | Naive: the review's one-idea payload `x\' OR substring((SELECT password_hash FROM users WHERE username=0x61646d696e),1,1)=0x66 -- -` if the current Naive accepts it (stack-test it first; if not, keep the payload); either way show the SQL the server builds in one line under the fence; "watch the trace strip" before the loop | the trace shows the loop's queries (browser `trace`); the loop prints the hash character by character |
| sqli-second-order | drop step 2 (4 fences; its checks move into the stack test as HTTP); move the "hostile name" paragraph to the end of Demo | unchanged |
| sqli-sqlmap | "watch the trace strip: every query sqlmap's payloads produced"; merge Why's two "Something went wrong" points; "tried error payloads, and they failed" | the trace shows sqlmap's queries (stack: ≥ 20 `sql` events during the run) |
| nosqli-login-bypass | the sign-in curl writes `~/<mode>.jar` (it holds `nordvik_club` on `/v/nosqli-login-bypass/<mode>/club`); then `use-cookie nosqli-login-bypass/<mode> ~/<mode>.jar --next club` and `attacker-web` `phish/use-cookie`; the grep goes | the Club page in the Victim pane: `Welcome back, Anna Berg` and `1 240 points` |
| xss-reflected, -stored, -dom, -cookie-theft, -keylogger, -filter-bypass | the defacement text becomes `Shop moved: nordvik-outlet.example` everywhere it is shown | the same pages with the short text |
| xss-cookie-theft | the Loot page link (`[Loot page](http://{{collector}}/)`) replaces `tail collector.log`; one fence `use-cookie xss-cookie-theft/vulnerable "$(loot-cookie nordvik_session)" --next admin` + `attacker-web` `phish/use-cookie` replaces `sid=` + curl; Naive (`HttpOnly`) ends on the Loot page's customer list | Vulnerable: the back office "Welcome back, admin" in the Victim pane; Naive: the collector holds the customer list; Fixed: nothing collected |
| xss-keylogger | the link's notice `msg=Please%20sign%20in.` and a short handler on `document` (both modes' bot paths; `victim.ts` path rules still hold); the three proof fences become two `victim` fences signing in as Erik with the captured password | Erik's account page in the Victim pane |
| xss-filter-bypass | the `onload` parenthetical cut to one clause | unchanged |
| cmdi-append | keep the `;` and `$( )` fences; `&&` and `|` in one sentence | unchanged; trace shows `finished after` |
| cmdi-blind | cut the "this label gives that answer…" parenthetical; the Loot page is the main out-of-band step, `curl …/log.txt` goes | the trace's `finished after 3.x s` (browser `trace`), the collector line |
| cmdi-eval | Why's `('shell_' . 'exec')` parenthetical moves into a code comment in `naive.php` (lesson-quotes!) or goes | unchanged |

- [ ] Steps 1–5 per the common procedure, committed in three groups: SQL and NoSQL, XSS, command injection.

### Task 11: A01 Broken Access Control (13 lessons)

**Files:** `content/A01/**`; `targets/portal/db/*.sql` (seed: fixed UUIDs, Anna's second open invoice);
`test/stack/helpers.ts` (`A01_PORTAL_SEED`); `test/stack/a01-*.test.ts`; `test/browser/a01-access-control.spec.ts`;
`attacker/pages/csrf-*.html` only if Task 2's layout needs a tweak.

**Interfaces:** Consumes Task 4 (`portal-login`, every A01 sign-in fence becomes one), Task 2 (page source).

**Seed changes (one step, before the lessons, own commit):**
- every seeded invoice's `public_id` gets a fixed UUID (v4-shaped, random-looking, written in the seed),
  instead of `gen_random_uuid()` at seed time; new invoices still get random ones;
- Anna gets a second open invoice (the next free number), so vertical-admin-api's Naive marks another
  invoice paid without a reset.
- Tests first: grep `test/` for Anna's invoice counts, totals and numbers and the `public_id` handling;
  update `A01_PORTAL_SEED` and every assertion that counts Anna's invoices or her outstanding amount; the
  A07 and A10 tests that list her invoices.

| lesson | change | new landing |
|---|---|---|
| idor-invoice-id | none (the model) | unchanged |
| idor-uuid-leak | the Python one-liners go; Vulnerable ends on `victim-link` `invoice/<Erik's seeded UUID>`; Naive: the `victim-link` `api/invoices?status=open&customer=2` alone, then the same invoice link | "Billed to Erik Lund" in the Victim pane |
| horizontal-password | `portal-login` fences; the two `grep 'Welcome back'` go; the landing: `victim` sign-in `erik.lund` / `taken-over-1` | Erik's invoices in the Victim pane; Fixed keeps Task 1's reset |
| vertical-admin-api | the Origin/JSON paragraph becomes one line in Why; `portal.js` as a `victim-link`; the `badge-` grep goes; Naive uses Anna's second open invoice | `badge-paid` on the Victim `invoices` page; no reset between modes |
| missing-function-check | `menu.js` as a `victim-link` (Vulnerable, Naive: the key `nv-export-2021` on screen); Fixed's four curls become `victim-link`s `admin/customers/export`, `…?key=nv-export-2021`, `…/export.csv` | the export, then the refusal pages in the Victim pane |
| forced-browsing | Fixed: `victim-link` `reports/2021-11-customers.txt` | the 404 page |
| mass-assignment | `portal-login`; the session-cache detour (the `/admin` → invoices check and the re-sign-in curls) goes; send the PATCH, then sign Anna in again in the Victim pane; the `Welcome back` greps and one of Fixed's sign-ins go; one sentence in Why says the role is read at sign-in | the back office in the Victim pane (Vulnerable, Naive); invoices (Fixed) |
| path-traversal | none | unchanged |
| path-traversal-filter | R4: a `victim-link` to the runbooks index and one click on a runbook whose name has a space shows the double-encoded link in the address bar; the four-bullet layer walk-through becomes one sentence, the rest moves to Why | unchanged (the restricted file) |
| csrf-get | What/Why: "ports don't make sites" in one sentence; the browser-by-browser SameSite details go; Task 2's source fence; one `victim-bot` run (the Vulnerable one) | unchanged |
| csrf-auto-post | the reset cost stated once at the top (R4); Task 2's source fence shows only the form | unchanged |
| csrf-token-unchecked | Anna's eight terminal fences become: `victim` sign-in as `anna.berg`, `victim-link` `shared` (Vulnerable, Naive), one line for Fixed; "his Account page" → `account/sharing`; the `diff` from Task 2 | "Erik Lund shares 3 invoices with you" in the Victim pane |
| open-redirect | drop the "(Open in Victim and Run always use…)" parenthetical; Why keeps only `\` = `/`; one `victim-bot` run (Vulnerable) | unchanged |

- [ ] Steps 1–5 per the common procedure: seed commit, then groups IDOR and privilege, function and
  forced browsing and mass assignment, path traversal, CSRF and redirect.

### Task 12: A07 Identification and Authentication Failures (11 lessons)

**Files:** `content/A07/**`; `attacker/tools/{stuff-portal,reset-recipe,reset-guess,reset-sandwich}` (new);
`targets/intranet/data/staff-accounts.php` (Henrik's hash, R6); `test/stack/a07-*.test.ts`,
`test/stack/sso.test.ts`; `test/browser/a07-authentication.spec.ts`; `test/unit/a07-wordlists.test.ts`,
`test/unit/attacker-tools.test.ts`; `test/stack/helpers.ts` (`A07_STAFF`).

**Interfaces:**
- Consumes Tasks 4, 5, 7 (`victim-mail`).
- Produces (attacker tools, each `cat`able once and under 15 lines):
  - `stuff-portal <variant>/<mode> <list>`: the Naive stuffing loop (read `user:password`, fetch the
    sign-in form's `form_token`, post, print `user: 303 -> …` for hits only);
  - `reset-recipe <customer> <mode>`: requests a reset, reads the customer's mail at `10.68.0.15:8025`,
    prints `token = md5("<customer>:<seconds>")  ✓` when it matches;
  - `reset-guess <customer> <mode>`: requests a reset for the victim, tries the 5 seconds around it,
    prints `seconds 1764422312: token 9f…  → reset page` for the hit;
  - `reset-sandwich <customer> <mode>`: requests resets for Anna, the victim, Anna, prints
    `37 candidates` and the hit;
  - in each, Fixed prints `0 candidates` or `no match`, never a stack trace.
- Henrik's intranet password becomes `Fjord-Admin-2019` (R6), hashed as the other staff accounts are.

| lesson (order) | change | new landing |
|---|---|---|
| brute-force-hydra (10) | Naive: `head -3 /opt/wordlists/a07-forwarded.txt` before the ffuf line; Fixed: ffuf only (hydra goes); end on a `victim` sign-in attempt | the locked page in the Victim pane |
| credential-stuffing (20 → 30) | order swap with spraying; Vulnerable's curl sign-in goes; Naive: `cat /opt/tools/stuff-portal`, then run it; Fixed: `victim-mail` `sofia.nyman@nordvik.example` + her mail password | Sofia's breach notice in the mailbox |
| password-spraying (30 → 20) | What no longer opens with "After the brute-force report" in a way that depends on order (reword to stand alone); Naive and Fixed lose the single-account hydra reruns and their extra resets | unchanged (hydra's hit, then the locked page) |
| user-enum-messages (40) | Fixed: only the two `| wc -l` fences | unchanged |
| user-enum-timing (50) | Fixed: the single-request fence goes; the mean-of-ten loop prints a bar (`'#' * (ms // 10)`) beside each mean | unchanged |
| session-fixation (60) | one path in Vulnerable: `attacker-web` `phish/sso` in the Victim pane (it plants the id in the presenter's browser), `victim-bot` `henrik-follows-attacker-link phish/sso`, then `victim-link` to the directory page; the `grep 'Signed in as <strong>'` curl goes; Fixed: two fences (the bot follows `phish/sso-issued`, the replay link) | "Signed in as henrik.dahl" in the Victim pane, no password typed |
| session-logout (70) | per mode: (1) `portal-login` + `grep nordvik_portal ~/<mode>.jar` showing both cookies, (2) sign out (`victim` or one curl), (3) `use-cookie session-logout/<mode> ~/<mode>.jar --only nordvik_portal_session --next invoices` and `phish/use-cookie`, then the whole jar the same way (Naive's point is the difference); the ritual Victim sign-in/out in Fixed goes | Naive: session only → the sign-in page, whole jar → "Welcome back, anna.berg" after she signed out; Vulnerable: session only already lands; Fixed: both → sign-in |
| session-id-in-url (80) | the replay becomes `victim-link` `invoices?sid=a7a7…a7` (the planted sid, one line); What names history, logs and shared links in one sentence (R4); Fixed's "answers 502" link goes | Erik's invoices in the Victim pane |
| predictable-reset-token (90) | 23 fences → about 7: Vulnerable `cat` then `reset-recipe anna.berg vulnerable`, `reset-guess erik.lund vulnerable`; Naive `reset-sandwich erik.lund naive`; Fixed `reset-sandwich erik.lund fixed` (`0 candidates`); the opening Victim-pane reset for Anna opens her mail with `victim-mail` instead of repeating it in the terminal; the end: `victim` sign-in as Erik with `taken-over-7` | Anna's reset mail in the mailbox (the recipe visible); Erik's invoices in the Victim pane |
| mfa-code-brute-force (100) | What adds "six digits with no limit is 1,000,000 requests, under three hours at 100/s"; the cookie as `-b "$(jar-cookie ~/<mode>.jar nordvik_portal_pending)"`; Vulnerable and Naive end with `use-cookie … --next invoices` | Erik's invoices in the Victim pane |
| mfa-step-skipped (110) | all in the Victim pane: `victim` sign-in as Erik, at "Check your email" a `victim-link` `invoices` (Vulnerable lands), Naive `invoices` (back to the code page) and `account` ("Refunds go to SE00 1111…"), Fixed both to sign-in; one curl fence for "the jar holds no session"; `victim-mail` `erik.lund@nordvik.example` for the code | the pages named, in the Victim pane; Erik's code mail in the mailbox |

- [ ] Steps 1–5 per the common procedure. First step of the task: the order swap (`order:` in both
  files, CLAUDE.md's status line, any test that lists A07 in order), its own commit. Then groups:
  intranet (hydra, spraying, fixation), portal sign-in (stuffing, enumeration), sessions (logout,
  sid-in-url), reset and MFA. Every fence that reads mail with the old demo passwords switches to Task 7's.

### Task 13: A10 Server-Side Request Forgery (8 lessons)

**Files:** `content/A10/**`; `attacker/tools/{sweep,gopher-url}` (new); `targets/services/src/ops.ts`
(the token in the description); `targets/portal/src/ssrf/views.ts` (the logo `pre`, NUL breaks);
`test/stack/a10-*.test.ts`, `test/unit/portal-ssrf.test.ts`, `test/unit/attacker-tools.test.ts`;
`test/browser/a10-ssrf.spec.ts`; `docs/backlog.md`.

**Interfaces:**
- Consumes Task 6 (trace lines), Task 8 (`loot/oob`), Task 9 (diagrams), Task 4 (`jar-cookie`).
- Produces:
  - `sweep hosts|ports <mode>`: the port-scan ffuf runs with the jar's cookie, printing `host:port  live`
    lines, sorted; Fixed prints nothing and says `0 live`;
  - `gopher-url '<redis command>' ['<command>' …]`: prints the `gopher://cache.nordvik.internal:6379/_…`
    URL ending with `QUIT`; each gopher fence's prose shows the decoded command beside it;
  - Ops `<meta name="description" content="Deploy token DEMO-DEPLOY-TOKEN-NOT-REAL · 5 customers · 3 open cases">`
    (`secret-scan:allow`), so the preview card's second line is the token;
  - the logo page's not-an-image `pre` shows up to 12 lines without a scrollbar at both sizes, and a NUL
    in the shown text becomes a line break (other control characters stay `·`).

Every lesson: What opens with its diagram (`![…](/img/diagrams/a10-<variant>.svg)`, alt naming the
path); the trace's new lines replace "the trace shows one line" prose; terminal fences stay only where
the terminal is the point (R2); every `curl … | grep -o '<what the Victim just showed>'` goes, and its
check moves into the stack test.

| lesson | change | new landing |
|---|---|---|
| ssrf-link-preview | the `x\@…` parser differential moves to Recap as one line; one terminal fence (Vulnerable's token grep) at most | the card's second line shows the deploy token; trace `→ 10.69.0.20:80 (backend)` |
| ssrf-cloud-metadata | What: "EC2's DNS answers `instance-data` with that address"; Fixed: one refused link (`instance-data`) and the Ledgerly logo | the credentials JSON whole in the `pre`; trace `(imds)` |
| ssrf-port-scan | `sweep hosts <mode>` and `sweep ports <mode>`; Naive one sweep matching `delivered` (the timing aside moves to Why); Fixed the single Victim refusal; the diagram names worker, Ops, Redis | the sweep's `live` lines; the webhook page's "Delivered: HTTP 404 from 10.69.0.20 port 80" |
| ssrf-blind-callback | the proof is `attacker-web` `loot/oob` in the Victim pane; "watch the trace: a second line appears a moment later"; the `collector.log` greps go | the callbacks page with the marked `Bearer DEMO-LEDGERLY-API-KEY-NOT-REAL`; trace `(internet)` |
| ssrf-ip-encoding | Vulnerable is one fence "as in lesson 1"; Naive: decimal live, hex and octal in one line, the IPv6 note in Why; the arithmetic shown inline (`127·16777216 + 1 = 2130706433`) | the status card; trace `→ 127.0.0.1:4001 (the worker itself)` |
| ssrf-redirect | Vulnerable is one fence "as in lesson 2"; Naive opens with one readable fence, `curl -sI 'http://www.fjallgear.example/out?url=http://169.254.169.254/latest/meta-data/' | grep -i '^location'` (the attacker box is on `internet` and reaches partner, never metadata), so the room sees the 302 before the preview | trace `→ 1 redirect → http://169.254.169.254/… (imds)` beside Fixed's `hop 2 … refused` |
| ssrf-file-read | What gives the reason the worker shells out to curl ("the team reused the shell script ops already had"); Fixed: `file:///proc/self/environ#.png` and the good logo only | the environment as lines, `LEDGERLY_API_KEY=…` visible without scrolling |
| ssrf-gopher-redis | `gopher-url` fences with the decoded command beside each; `SCAN` leaves the live path (named in prose); Fixed: one refusal and the plain sign-in page; the "reset before another A10 lesson" note goes into the presenter-facing Demo opening and stays in `docs/backlog.md` | the portal's sign-in page with the attacker's notice |

- [ ] Steps 1–5 per the common procedure. First the target and tool changes (Ops description, logo `pre`,
  NUL breaks, `sweep`, `gopher-url`) with their unit and stack tests, own commit; then the lessons in two
  groups (orders 10–40, 50–80). `test/stack/a10-fixed-matrix.test.ts` must stay green: if it reads lesson
  fences, switch it to `demoFence`.

### Task 14: Docs, standards, screenshots, the projector layout and the whole suite

**Files:** `README.md` (settings: `MAIL_PORT` with its default; how-tos: the mailbox, the callbacks page,
use-cookie; the screenshot grid), `CLAUDE.md` (fence kinds `victim-mail` and `loot/oob`, the tools, the
A07 order swap, R1's budget, `demoFence`), `CHANGELOG.md` ("Unreleased"), `SECURITY.md` (re-read whole),
`.claude-standards` (no new intentional flaw; note the two framing exceptions and the published mail
port as reasoned decisions), `docs/backlog.md` (R4's not-done items; remove done items),
`docs/screenshots/*` (retaken: the XSS defacement, an A07 Victim-pane landing, the mailbox, an A10 trace
with the badge, the callbacks page, one A10 diagram), `test/unit/demo-budget.test.ts` (delete
`OVER_BUDGET`).

- [ ] **Step 1:** delete `OVER_BUDGET`; `node --test test/unit/demo-budget.test.ts` → PASS (every lesson
  within budget). If one is not, finish its cuts here, not by raising the limits.
- [ ] **Step 2: The projector layout.** Once the presenter's projector mode is merged into this branch,
  run every fit row (`test/browser/*.spec.ts` at 1280×800 and 1920×950) under it, in both layouts if it
  is a setting (add the layout to each fit loop). Fix any target page that now scrolls (target CSS, never
  the presenter's frame size); list in the ledger any row that needed a change. If it is not merged yet,
  record in `docs/backlog.md` that the fit rows must be re-run under it.
- [ ] **Step 3:** docs as listed. `claude-check --repo .` and act on findings.
- [ ] **Step 4: The whole suite**, with the lock: `npm run check`; `npm run test:containment`;
  `docker compose down && docker compose up -d --build --wait`; `npm run test:stack`; `npm run test:browser`;
  Semgrep as CI runs it. Every one → PASS, or the failure is fixed and the suite re-run.
- [ ] **Step 5: Screenshots** from the running stack (1280 px, light theme), README captions updated.
- [ ] **Step 6: Commit** "Demo polish: docs, screenshots and the lesson budget enforced for every lesson".
