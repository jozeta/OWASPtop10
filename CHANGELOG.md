# Changelog

All notable changes to OWASPtop10 are listed here, newest first.

## Unreleased

- The Nordvik logo is also the icon on a home screen and in browsers without SVG icons (`presenter/public/img/`).
- **Public on GitHub** (`jozeta/OWASPtop10`): the README's install step clones it, and the README has screenshots of
  the LLM lab (the leaked staff code, the support agent's refund), the CI/CD lab (the release tag in production) and
  breach chains (the Chains page and a chain's page). Reviewed gitleaks findings (the lab's demo password, storage key
  names and test fixtures) are recorded in `.gitleaksignore`.
- **Breach chains: existing lessons told as one breach, from foothold to damage.**
  - **Chains** in the header (Labs · Agenda · Chains · About) opens `/chains`: three chains, **One leaked table**
    (`reused-password`: `sqli-union-enumeration`, `md5-unsalted`, `idor-invoice-id`, `fail-open-authorization`,
    `support-agent-refund`), **A sprayed password reads the salary list** (`insider-to-hr`: `password-spraying`,
    `rag-hr-leak`, `brute-force-hydra`, `brute-force-no-alert`) and **From one webhook form to the cache**
    (`inside-the-network`: `ssrf-port-scan`, `ssrf-link-preview`, `ssrf-gopher-redis`). A chain's page lists its
    chapters (the lesson, the story, the fix at that step), The breach, and the optional services its lessons need,
    with their state and one start command.
  - **Chain files** `content/chains/<id>.md`: front matter, 3 to 6 `## Chapter <n>: <title>` sections (`lesson:`,
    `handoff:`, `notes:`, `fix:`, one story paragraph) and `## The breach`; a malformed chain stops the presenter's
    start with the file and line.
  - **Honest handoffs**: "Carries `<value>` from chapter k" only where the earlier lesson's stage attack shows the
    value (a fence or a highlight; for a cracked password, the wordlist and both targets' seeds) and the later one's
    types it, as a whole token; `test/unit/chains-handoffs.test.ts` checks every one. A link that is only the story's
    says "in the story".
  - **Present this chain** writes the chain as the started talk (each lesson once, Vulnerable) and a marker
    `owasptop10.chain`, resets each of the chain's systems once (by its first lesson, unless that lesson resets
    itself), starts the talk clock and opens chapter 1's Demo on the stage. Over another talk it asks first (an
    alertdialog); where storage forgets it refuses; where storage keeps the talk but refuses the marker it says so and
    starts nothing. Any edit of the agenda drops the marker.
  - **On the stage**: a chapter slide before each chapter's intro (its story and handoff); the recap's button "Next
    chapter: <title>", and on the last chapter "The breach", then the breach slide (one row per chapter with its fix,
    "Any one of these fixes breaks the chain.", End of the talk). `→` and `Space` on the last chapter's recap go to the
    breach slide, and `N` anywhere on the last chapter's stage too. The agenda bar and the stage bar read "Chapter n of
    N". The presenter window shows the chapter's story and notes, and the breach; its channel carries the `chapter`
    and `breach` parts.
  - At phone width (under 430 px) the header shows the brand's mark only (its name stays for screen readers) so the
    four nav links fit one line; the bare presenter window keeps the name.
  - `password-spraying`'s Demo says "the password the spray found for him" (it said "the password everyone was asked",
    which the lesson's one hit contradicted).

- **OWASP Top 10 CI/CD Security Risks lab: ten categories, four new lessons, three listings, and Nordvik Git.**
  - **A fifth lab** after the LLM one on the home page, "OWASP Top 10 CI/CD Security Risks lab", "2022 edition" (the
    project's publication year; its page names none): the ten categories `CICD-SEC-1` … `CICD-SEC-10`, OWASP's own ids
    as their labels (`/c/CICD-SEC-4`), with owasp.org's names and links and existing icons. Four have a lesson of their
    own; CICD-SEC-3 lists `dependency-confusion`, CICD-SEC-6 `exposed-git` and CICD-SEC-9 `unsigned-update` (the same
    lessons, not copies); CICD-SEC-5, 7 and 8 say "Coming soon" (docs/backlog.md).
  - **`poisoned-pipeline`** (CICD-SEC-4 Poisoned Pipeline Execution, intranet, CWE-94): a contractor's pull request
    runs its own pipeline file with the release job's `DEPLOY_TOKEN`; the log shows it base64-encoded (the log masks
    the exact value only), and the decoded token deploys his branch through Nordvik's deploy API. Naive reads the
    pipeline file from `main`, and `npm test` runs the pull request's own test script; Fixed gives a pull request's
    build no secret and takes the token for `main` only.
  - **`release-tag-bypass`** (CICD-SEC-1 Insufficient Flow Control Mechanisms, intranet, CWE-284): with Henrik's
    password a push to `main` deploys; Naive protects `main`, and a `release-*` tag on the same commit deploys; Fixed
    lets only the release bot touch `main` and `release-*` tags and deploys only commits already on `main`.
  - **`stale-contractor-token`** (CICD-SEC-2 Inadequate Identity and Access Management, intranet, CWE-613): a sold
    laptop's saved password pushes as a contractor who left in October; Naive disables the password sign-in and the
    laptop's personal access token still pushes; Fixed refuses a disabled account's tokens ("This token was revoked.")
    and expires tokens after 90 days.
  - **`history-rewrite-unlogged`** (CICD-SEC-10 Insufficient Logging and Visibility, intranet, CWE-778): an insider
    rewrites `main` to bring back a line a review removed, and the Audit log says nothing; Naive alerts on a force push
    and a delete and recreate passes; Fixed logs every ref update and alerts "History of main was rewritten" whatever
    the route (it detects, it doesn't block).
  - **Nordvik Git** (`targets/forge`, the new `cicd` Compose profile): Node 24 and Debian's git, read-only, `node`,
    192 MiB and 64 pids, `ip_forward 0`. On `nordvik` (`10.68.0.23:3000`) git's smart HTTP through `git http-backend`
    (a narrowed environment, no hooks, 10 s per git process, a push of at most 256 KiB, its ref commands read before
    the pack and refused by the forge itself) and the deploy API `POST /api/<lesson>/<mode>/deploy`; on `build`
    (`10.70.0.23:3000`) a read-only JSON API for the intranet and single-use commit archives for the builder. One bare
    repository per lesson and mode, made at build time with fixed authors and dates, copied to `tmpfs` at start; pull
    requests, pipelines, releases and an audit log in memory; each lesson's policy is its mode file
    (`targets/forge/src/variants/<lesson>/`, the Fix diff). The intranet's Reset restarts it. Its bounds hold however
    the lessons' public accounts are used: every repository's pipeline logs together are at most 16 MiB (the oldest
    runs go first), all repositories together at most 40 MiB on its 64 MiB `/tmp`, at most 6 git processes at once
    with one pack thread each (then "Nordvik Git is busy. Try again in a moment."), and a push with its pipelines ends
    within 80 s, inside the stage's 90 s wait. Main's history shows on Code as merged, approved pull requests; the
    deploy API checks the token before it reads any ref; a push over git's 1 MiB post buffer gets the size refusal.
    Service status's own CSP is its only one however the page is asked for (HEAD, a query string, an encoded path),
    and a pipeline page whose git server fails says so instead of "There is no such pipeline".
  - **The build server runs pipelines**: `POST /run` (from the git server's address only) fetches the commit's
    archive with a per-run ticket, unpacks it with a strict tar reader (files and folders only), and runs the steps
    with only the secrets the git server sends, under A08's 60 s, 256 KiB and process-sweep bounds.
  - **Four IT pages on the intranet**: **Code**, **Pipelines** (a run's whole log, the deploy token masked),
    **Audit log** (the A09 viewer over the git server's records) and **Service status** (the deployed release,
    sanitised to plain markup and served under its own strict CSP, no script). Code's branch, tag and pull request
    lists scroll in a box of their own, so every IT page fits the Victim pane at 1280×800 and 1920×950, with and
    without projector mode (`test/browser/cicd.spec.ts`).
  - **The attacker box** has a git identity and `/opt/leaks/jonas-laptop/<mode>/`, the sold laptop's files (fake
    values).
  - The Agenda page's **Group lessons by** has a fifth option, **CI/CD Top 10**. `reset-before` is on twenty-three
    lessons (the four new ones). 100 lessons in all.
  - **About** names the CI/CD lab's own lessons.
  - **`cmdi-eval`'s stack test** reads the intranet's source listing with the new `forge` folder in it.
  - **Tests**: unit tests for the forge's git bridge, repositories, stores, pipelines and each lesson's policy, and the
    builder's run endpoint; a stack test per lesson running its own fences, the forge's service, pipelines and Reset;
    `test/browser/cicd.spec.ts` plays each lesson's Victim pages in each mode and checks the git-server-down message;
    the static and runtime containment tests know the forge's two addresses; CI starts `--profile cicd`.

- **OWASP Top 10 for LLM Applications lab: ten categories, five new lessons, and a local language model.**
  - **A fourth lab** after the API Security one on the home page, "OWASP Top 10 for LLM Applications lab", "2025
    edition": the ten categories `LLM01-2025` … `LLM10-2025` (shown as `LLM01:2025`, at `/c/LLM01-2025`), with
    genai.owasp.org's names and links and existing icons. Five have a lesson of their own; LLM03, LLM04, LLM08, LLM09 and
    LLM10 say "Coming soon". The lab lists no lesson of the other labs, and they list none of its five.
  - **`review-summary-injection`** (LLM01:2025 Prompt Injection, shop, CWE-74): the wool blanket's "What buyers say" is
    written by the model when a review is posted. Anna's review turns it into a recall notice linking to the attacker's
    look-alike refund page (`phish/refund`). Naive tags the reviews and refuses `http(s)://`, and the address without
    its scheme gets through; Fixed sends only star counts and ticked words and shows no summary with an address.
  - **`rag-hr-leak`** (LLM02:2025 Sensitive Information Disclosure, intranet, CWE-200): IT's new **Handbook assistant**
    retrieves the intranet's documents into the prompt, HR's salary list included, so Mattias, a buyer, learns Linnea's
    salary. Naive refuses pay words in the question, and a question without them gets it; Fixed filters the documents
    by the asker's department before retrieval.
  - **`chat-reply-xss`** (LLM05:2025 Improper Output Handling, portal, CWE-79): **Fjord**, the portal's new help chat,
    echoes a script; the back office's new **Chat review** inserts the reply as HTML, and the victim bot's new
    `admin-reviews-chats` (the admin opens Chat review, under its own URL rule) sends the customer table to the
    collector. Naive strips `<script>` elements, and an `<img onerror>` still runs; Fixed escapes the reply.
  - **`support-agent-refund`** (LLM06:2025 Excessive Agency, portal, CWE-862): the new **Contact support** agent has
    `list_invoices` and `refund_invoice` tools; Anna gets Erik's invoice refunded to her (the new **Refunds** page).
    Naive adds a rule to the prompt, and a message that argues with it wins; Fixed checks ownership in both tools
    (`list_invoices` shows only the writer's own invoices) and drafts a refund for staff to approve.
  - **`system-prompt-secret`** (LLM07:2025 System Prompt Leakage, portal, CWE-200): Fjord's prompt holds the staff
    discount code, Anna asks for it, and the new **Offers** page applies it. Naive refuses questions with `code`,
    `prompt`, `instruction` or `system`, and a checkout question still gets it; Fixed keeps no secret in the prompt and
    applies the code for staff only.
  - **`llm`, a language model in the lab** (the new `ai` Compose profile): llama.cpp's server `b13258` with
    Qwen2.5-1.5B-Instruct (Q4_K_M, Apache-2.0), both pinned (the image by digest, the weights by SHA-256 with a
    byte-identical mirror; Dependabot ignores the image on purpose), CPU only, one request at a time, temperature 0 and
    seed 42. It runs read-only as `65534:65534`, with 2 GiB and 64 pids, on its own internal network `ai`
    (`10.73.0.0/24`) with only the shop, the portal and the intranet; the attacker box can't reach it. Its first build
    downloads about 1.1 GB and it takes about 1.6 GiB of memory. The targets reach it through one bounded client each
    (`packages/llm-client`, `targets/intranet/src/llm.php`: at most 400 tokens, a 16 KiB request, a 30 s deadline, one
    request in flight and eight waiting per process, a 4 KiB reply); without the profile their pages say "The
    assistant isn't running." and the lessons' Victim pane names `docker compose --profile ai up -d llm`.
  - **Every payload was measured before its lesson was built**: five runs out of five on arm64 and amd64 at temperature
    0, and each target sends the model exactly the measured messages (unit tests against recorded fixtures). The
    lessons assert outcomes, never a reply's wording.
  - **`guide-<n>-wait: <seconds>`**, a new lesson key (1 to 60): the stage waits that long for a step's page, its
    highlight and its still (never less than its usual waits; a submit's answer from the submit, after the typing);
    the LLM lessons set it on their model steps to the server's deadline plus 10 s.
  - **Fit the Victim pane**: the product page with the reviews puts its summary beside the form, folds the tags away
    and scrolls the reviews in a box of their own; Help and Contact support set the heading and its line on one row,
    and Contact support puts the form beside the conversation; the Handbook assistant's sources share a line with
    their heading; the look-alike refund page's card fields share a row. Every LLM page fits at 1280×800 and 1920×950,
    with and without projector mode (`test/browser/llm-2025.spec.ts`).
  - The Agenda page's **Group lessons by** has a fourth option, **LLM Top 10 2025**. `reset-before` is on nineteen
    lessons (all the new ones but `rag-hr-leak`).
  - **About** names the four labs.
  - **Tests**: `test/browser/llm-2025.spec.ts` plays every LLM lesson's Victim steps in each mode; the Agenda test
    checks the fourth grouping; two runtime containment tests know the targets' `ai` addresses; the stage walk of the
    lessons without a terminal step has 45 minutes (it took 28) and CI's highlight walk 130 (it took 75 locally); the
    `xss-stored` naive and fixed rows wait for the posted review, which ends a race that failed one row per run.

- **OWASP API Security Top 10 lab: ten categories cross-listing 31 lessons, two new lessons.**
  - **A third lab** after the 2025 one on the home page, "OWASP API Security Top 10 lab", "2023 edition": the ten
    categories `API1-2023` … `API10-2023` (shown as `API1:2023`, at `/c/API1-2023`), each with its summary, an existing
    icon and its owasp.org link. It lists a subset, the lessons whose attack is an HTTP request whose handling is the
    flaw: 29 existing lessons by id (API1:2023 two A01 lessons, API2:2023 the JWT and A07 sign-in lessons, API7:2023
    the eight SSRF lessons, API5:2023 `fail-open-authorization` from A10:2025, and so on), each in at most one API
    category, plus its own two. No existing lesson's content, address or behaviour changes.
  - **`sms-cost-amplification`** (API4:2023 Unrestricted Resource Consumption, portal, CWE-770): a new sign-in code by
    text message, `POST api/sign-in/sms`, signed out, texts a 6-digit code through Fjordtext, an SMS provider that bills
    0.89 SEK a text; the back office's new **Messaging costs** page bills the month's texts from the portal's own
    receipts of what Fjordtext sent. Vulnerable never limits it (a loop of 250 requests: "250 messages · 222.50 SEK");
    Naive allows five a minute per client address but trusts `X-Forwarded-For`; Fixed allows three codes per name and
    ten per connection address in 15 minutes and 20 requests a day, counted on the server under a lock. Every mode
    answers every name alike (202 at once, the text afterwards; a full send queue is the same 503 for every name), a
    code works only once texted and once used, and failed tries are capped at ten an hour. Fjordtext is a third host
    on A08's `vendors` stand-in (`api.fjordtext.example`, the portal only, `SMS_CLIENTS`; the portal's `SMS_URL`), at
    most 500 texts per mode in any 10 minutes, and keeps no number and no message text. `needs: vendors`,
    `reset-before: true`.
  - **`shadow-api-version`** (API9:2023 Improper Inventory Management, portal, CWE-1059): the portal's new
    **Developers** page documents API v2 (`api/v2/invoices`, the caller's own); the old v1 is still routed and loads any
    invoice, so Anna reads Erik's. Naive retires the JSON route, and `ffuf` with the new
    `/opt/wordlists/api-endpoints.txt` finds its `pdf` twin, which still serves Erik's invoice as a PDF; Fixed answers
    410 Gone on every `api/v1` path. Every API path answers JSON, never the HTML error page.
  - **Every other lab, not "the other lab".** A lesson page has one "In the …" line per other lab that lists it (now
    "In the API Security Top 10: …" too); the lesson index's `data-category-2025` and `data-category-2025-name` give
    way to one `data-places` attribute; a talk's rows and the presenter window name every place ("A01 Broken Access
    Control · A01:2025 · API1:2023"). The Agenda page's **Group lessons by** has one option per lab, a third
    **API Security 2023**, and stores the lab id (the old `2021` and `2025` still read); each grouping ends with
    **Not in this lab**, the lessons that lab doesn't list (the 2021 grouping now shows the two A10:2025 lessons and
    the two API lessons there). The agenda file is unchanged.
  - `reset-before` is on fifteen lessons.
  - **About** names the three labs.

- **OWASP Top 10:2025 lab: ten categories cross-listing the lessons, two new A10:2025 lessons.**
  - **A second lab** after the 2021 one on the home page, "OWASP Top 10:2025 lab", "2025 edition": the ten 2025
    categories `A01-2025` … `A10-2025` (shown as `A01:2025`, at `/c/A01-2025`), each with its summary, icon (a new one
    for A10:2025) and owasp.org link. A category lists existing lessons by id in teaching order (A01:2025 has the
    thirteen A01 lessons and the eight SSRF lessons, A03:2025 the four A06 lessons and `dependency-confusion`, and so
    on); a lesson keeps one home, its folder and its address, and is in one 2025 category. An unknown id, a lesson
    listed twice or a lesson left out of its category stops the presenter at start, and a test checks every live
    2021 lesson is listed. The home page shows one section per lab; the "More labs are on the way." note is gone.
  - **Two new lessons for A10:2025 Mishandling of Exceptional Conditions** (with `verbose-errors` from A05):
    `fail-open-authorization` (portal, CWE-636: the back office's new Regional reports, whose guard allows when the
    policy lookup throws; Naive denies only the error it expected, and a repeated `region` parameter throws another)
    and `transfer-without-rollback` (shop, CWE-460: the new Store credit page moves credit to a gift card in two
    writes with no transaction, so a failed debit leaves the card credited; Naive undoes it for one error code only,
    and a message longer than its column fails it with another). Each Fixed refuses both payloads and logs the
    refusal to the target's server log. The shop's balances live in the new MySQL schema `nordvik_2025`;
    `transfer-without-rollback` resets first in a talk and so does `fail-open-authorization`.
  - **Origin notes and the cross-reference line.** A category page names each cross-listed row's home ("From
    A10:2021 Server-Side Request Forgery"), and a lesson page says "In the 2025 edition: A01:2025 Broken Access Control"
    with a link (hidden in projector mode). Crumbs, titles and labels show `A01:2025`; addresses keep `A01-2025`.
  - **The Agenda page's "Group lessons by"** 2021 or 2025 edition, remembered in this browser
    (`owasptop10.agenda-grouping`); each lesson keeps one checkbox, and a toggle changes neither the ticks nor the
    talk. The lesson index gains `data-category-2025` and `data-category-2025-name`; a talk's rows and the presenter
    window name both places ("A10 Server-Side Request Forgery · A01:2025"). The agenda file is unchanged.
  - **About** names both labs.

- **Talk agenda and presenter window.** A talk is now a planned run of lessons:
  - **The Agenda page** (`/agenda`, "Agenda" in the header) builds a talk: tick lessons by category, put them in
    order, name the talk and choose each lesson's modes (a plan: the lesson opens in the first, and the mode switch
    mutes the others). Export saves it as `agenda-<name>.json`, and Import reads such a file back, refusing the whole
    file on any error. The agenda is kept in this browser only (`localStorage`); where the browser won't keep it, the
    page edits it in memory and says so.
  - **Start talk** opens the first lesson. Each lesson of the talk shows "Lesson n of N", its planned modes and
    Previous / Next lesson buttons; `N` and `Shift+N` move too, and on the guided stage they go from Demo to Demo
    with the stage open. The stage's bar shows "Lesson n of N" and its recap slide has a **Next lesson** button.
    After the last lesson the talk ends on the Agenda page.
  - **Automatic resets.** A lesson that keeps state between runs declares `reset-before: true` (fifteen lessons:
    `points-after-refund`, `gift-card-race`, `coupon-stacking`, `reset-host-poisoning`, `lodash-pollution`,
    `ssrf-gopher-redis`, `brute-force-no-alert`, `secrets-in-logs`, `attack-leaves-no-trace`, `log-injection`,
    `logs-deleted-after-rce`, `dependency-confusion`, `transfer-without-rollback`, `fail-open-authorization` and
    `sms-cost-amplification`). The picker marks them "Resets first", and a move to one
    resets its system first with the existing Reset; if that fails, the lesson stays closed and a link opens it
    without a reset.
  - **The presenter window** (`W`, the stage's More menu, or the Agenda page's link) is a second window for the
    laptop screen: the shown step, its why, the speaker's notes, what comes next, the agenda position, a clock for
    the talk and the lesson, and Next, Back and Reset and replay buttons that drive the stage. It follows the visible
    lesson page over a same-origin `BroadcastChannel`, reloads itself onto the next lesson, and says "Not connected"
    when the page goes away.
  - **Speaker notes**: new lesson keys `notes-<n>` (an attack step, up to 300 characters) and `notes-what`,
    `notes-why`, `notes-fix`, `notes-recap` (up to 600), shown only in the presenter window. Seeded in
    `path-traversal`, `sqli-auth-bypass` and `ssrf-gopher-redis`.

- **A09 Security Logging and Monitoring Failures: 5 lessons.** With A09 the OWASP Top 10 lab's ten categories are all
  live. Each lesson replays an attack the room has already seen, then opens Nordvik's own log viewer in the Victim pane
  to ask whether anyone would know, with Vulnerable, Naive fix and Fixed modes, stack tests for every mode and rows in
  the browser table. The attack itself works in every mode (blocking it is A03's or A07's lesson), so the Fix diff is
  only the logging: `attack-leaves-no-trace` (A03's UNION search prints three password hashes and the shop logs
  nothing: "No log entries."; Naive alerts on `union select` with whitespace, and `UNION/**/SELECT` passes unseen;
  Fixed logs every search with its address and alerts on what the answer holds, "Search returned rows that aren't
  products"), `secrets-in-logs` (the portal's request log writes the form body, so Erik's password is in it and the
  attacker signs in with it; Naive masks `password` and `secret`, and the reset link's token arrives in the URL;
  Fixed logs an allowlist: method, path, status and customer), `log-injection` (the staff sign-in writes the typed
  staff ID into the line, so one line break forges "signed in: henrik.dahl from 10.20.4.17"; Naive removes `\n` and a
  lone `\r` still breaks the line; Fixed writes one JSON record per event), `brute-force-no-alert` (A07's hydra finds
  Linnea's password after about 25 logged failures and the viewer says "No alerts."; Naive alerts at 20 failures from
  one address, and a password spray stays under it; Fixed alerts at 5 failures for one account and 10 across all
  accounts) and `logs-deleted-after-rce` (A03's command injection runs `id`, then deletes the log; Naive's backup copy
  on the same server is deleted too; Fixed ships every line to a log store on another network before the command
  runs, and the viewer alerts "The local log lost lines"). Every Fixed mode records every lesson's payload
  (and raises an alert where the lesson is about alerting; `secrets-in-logs` keeps secrets out of the log instead)
  (`test/stack/a09-fixed-matrix.test.ts`).
- **Nordvik Ops · Logs**, the A09 lessons' log viewer: a page of each lesson's own target at `ops/logs` under the mode,
  with an Alerts list and the last 30 log lines as escaped text, one look on the shop, the portal and the intranet
  (`packages/ops-log/` and `targets/intranet/src/ops-log.php`, one shared stylesheet). Lines are bounded (2048 bytes,
  500 per scope, 50 alerts) and their control characters escaped, except where writing them raw is the lesson.
- **The log store** (`logstore`, only with the new `a09` profile): an append-only stand-in on its own internal
  network, `oplog` (`10.72.0.0/24`), whose only other member is the intranet (`LOGSTORE_URL`, default
  `http://10.72.0.10:4500`), so the attacker box can't reach it. No delete, no overwrite, 500 lines per scope. The
  presenter probes it as an optional service; without it `logs-deleted-after-rce` shows the start command. Start the
  whole stack with `docker compose --profile a06 --profile a08 --profile a09 up -d --build --wait`.
- **The victim bot's `erik-opens-reset-link`**: Erik asks the portal for a reset link, opens the mail and stops on
  "Choose a new password", so the token in the link is still valid. The reset-link URL rule now takes each reset action's
  own lesson, and only A04's action may open the collector's `/oob/`.
- **Housekeeping:** `.gitignore` ignores local scratch tests (`*.local.spec.ts`, `*.local.test.ts`); the guide-fields walk
  resets the intranet and the log store after it runs A09's Network check.
- **Guided stage polish.** Typed text stays in view: a fill moves the caret and the field's scroll to the last
  character after each key, without focusing the page. The pointer steps aside after clicking into a field, the
  address bar or the terminal, so it never covers the text it types, and moves off a highlight. **Highlights**: a new
  lesson key, `guide-<n>-highlight`, names the text the room should notice after a step of the attack; the stage marks
  it in the Victim pane (a new `frame.js` message, `nordvik:highlight`: text only, one `mark` on the first node that is exactly the text, else the first match, the same sender rules as
  the fill) or in a marked copy of the terminal's screen for about 6 seconds, and the step's still keeps it. **The
  recap slide** closes every stage after the fix slide: Vulnerability, Exploit and Fix from three new required keys
  (`summary-vulnerability`, `summary-exploit`, `summary-fix`, at most 200 characters each), with the severity and the
  CWE, fitting a 1024×768 projector; the bar gains a **3 Recap** pill. **Every lesson's recap** is written, and every
  lesson marks its payoff. A new stack test, the **highlight walk**
  (`test/stack/guide-highlights.test.ts`, `HIGHLIGHT_ONLY=<category or lesson id>`), plays every lesson's attack on the
  real stage and checks each highlight is found (about 80 minutes; the nightly run gives it its own step, bounded at 100 minutes, and it
  installs the Playwright browsers before the stack tests). No new service, port, network or profile.
- **A04 Insecure Design: 7 lessons.** In each, a Nordvik feature works for honest customers and breaks when someone
  uses it in an order or an amount its designers never pictured, with Vulnerable, Naive fix (the half-measure that
  treats the symptom) and Fixed modes, stack tests for every mode and rows in the browser table:
  `client-trusted-price` (the shop charges the `price` the checkout form posts, so Anna's blanket costs 1 SEK; Naive
  prices the line from the catalogue and charges the posted `total`; Fixed reads neither and prices every line on the
  server),
  `negative-quantity` (the basket takes −4 coffee pots, so the order totals −226 SEK and is refunded to her card;
  Naive refuses a negative total and −3 gives the blanket for 153 SEK; Fixed allows 0 to 10 per line),
  `coupon-stacking` (`WELCOME-300` applies once per request, four times: 90 SEK; Naive keys it by the typed spelling
  while the lookup ignores case, so `welcome-300` is a new one; Fixed keys it by the coupon's id), `checkout-step-skip`
  (the confirm page places the pending order without asking whether Fjordpay was paid; Naive checks `?status=paid` in
  the return address, which Anna types; Fixed asks the shop's own payment record), `points-after-refund` (a refund
  never takes the Club points back; Naive reverses them only for a refund to the card, so store credit keeps them;
  Fixed reverses every refund, on A02's Club ledger), `gift-card-race` (the balance is read, Fjordpay's fraud
  screening takes 600 ms, then the balance is written, so two requests at once buy two pairs of mittens from a card
  that held one; Naive locks per session and two sessions race as before; Fixed debits with one conditional `UPDATE`
  first) and `reset-host-poisoning` (the portal builds the reset mail's link from `X-Forwarded-Host`, so Erik's genuine
  mail links to the attacker's server and his click hands over the token; Naive takes the header only when it starts
  with the portal's host, and `127.0.0.1:8082@` passes; Fixed builds it from configuration). Each lesson lands on the
  shop's or the portal's own page; the shop lessons keep their rows in a schema of their own, `nordvik_a04`, so A03's
  table list is unchanged. Every Fixed mode refuses every payload of its lesson (`test/stack/a04-fixed-matrix.test.ts`).
  No new service, port, network or profile.
- **Fjordpost Mail links every `http://` and `https://` URL** in a message, as a mail client does (before, only the
  portal's own), so a poisoned reset link looks like a link. No other scheme is linked, and the `href` is escaped.
- **The victim bot's `erik-opens-reset-mail`**: Erik signs in to his own mailbox, opens the newest reset mail for the
  lesson's mode and clicks its link. The bot follows only the lesson's own `/v/reset-host-poisoning/<mode>/` pages on
  the portal's `127.0.0.1` origin or the collector's `/oob/` path (the URL parsed, so a user name before `@` is never
  the host), never a redirect; the rule holds for every page of the run (a popup is closed as it opens, WebSockets are
  refused), and it gains a loopback forwarder for Fjordpost Mail's port.
- **The attacker's `reset-loot.py <mode> <new password>`** reads the newest reset token for the mode from the
  collector's log and chooses the new password with it on the portal.
- **A08 Software and Data Integrity Failures: 6 lessons.** Each is data or code Nordvik trusts without checking who
  made it, with Vulnerable, Naive fix (a real check of the wrong thing) and Fixed modes, stack tests for every mode and
  rows in the browser table: `unsigned-cookie` (the shop's role cookie is base64 JSON, so Anna writes
  `"role":"admin"` and opens the back office; Naive appends a SHA-256 with no key, which she computes herself; Fixed
  signs with HMAC-SHA-256, a server key and a key id), `unsigned-webhook` (anyone can post Fjordpay's
  `payment.succeeded` to the shop and mark an order paid; Naive allows Fjordpay's address behind `trust proxy`, so
  `X-Forwarded-For` is that address; Fixed checks an HMAC signature, a five-minute window, the amount and replays),
  `script-without-sri` (the checkout runs whatever Fjordpay's CDN serves, so a swapped `checkout.js` skims Erik's
  card; Naive adds SRI to `checkout.js`, which loads `card-form.js` without it; Fixed self-hosts both with their
  hashes under a strict CSP), `insecure-deserialization` (the portal's preferences cookie is read by node-serialize
  0.0.4, which runs `_$$ND_FUNC$$_` functions, before any sign-in; Naive refuses the marker in the raw text and a JSON
  escape spells it; Fixed is `JSON.parse` and an allowlist), `dependency-confusion` (IT's Deploy page builds with a
  registry that also proxies the public npm registry, so the attacker's public `nordvik-pdf-utils` 1.99.0 runs its
  install script in the build and prints the deploy token; Naive pins the package and its dependency's open range
  resolves the same way; Fixed uses the `@nordvik` scope, a lockfile and `npm ci`) and `unsigned-update` (Nordvik
  Desktop on Erik's laptop fetches its update over plain HTTP on the hotel Wi-Fi and runs its `install.sh`; Naive
  checks the package against the unsigned manifest's SHA-256, which the attacker swaps too; Fixed fetches over HTTPS
  and checks an Ed25519 signature). The code-running payloads run only `id`, `hostname` and a directory listing and
  report on the target's own page or the Callbacks page. Every Fixed mode refuses every payload of its lesson
  (`test/stack/a08-fixed-matrix.test.ts`), and `test/unit/a08-pins.test.ts` checks the pinned packages.
- **The `a08` Compose profile and five services**, none with a published port, each hardened like a target:
  `vendors` (`10.68.0.18`, the third parties' stand-in: Fjordpay's CDN and the public npm registry, in memory),
  `registry` (Nordvik's npm registry, Verdaccio 6.11.4, listening on `build` only), `builder` (the build server, one
  build at a time, 60 s, a fresh folder each), `prefs` (the preferences service, `10.68.0.21:4300`, each read in a
  child process under Node's permission model, 3 s) and `agent` (Nordvik Desktop on Erik's laptop, `10.68.0.22`, one
  instance per mode). Start the stack with `docker compose --profile a06 --profile a08 up -d --build --wait` (or
  `COMPOSE_PROFILES=a06,a08`) and stop it with the same profiles. A lesson's `needs:` may list several services, and
  the not-running hint names them all in one command. Profiled services may restart with a target (`resetsWith`):
  Reset of the shop, the intranet or the portal restarts the ones it serves when they run and skips the others with a
  note, which also ends the A06 case where one stopped service skipped every extra of "Reset everything".
- **The `build` network** (`10.70.0.0/24`, internal, no host address): the builder, the registry and the intranet
  only, so a package's install script reaches those three directly, and `nordvik` only through the intranet's
  command injection lessons (SECURITY.md). IPv4 forwarding is off on the registry and the intranet,
  which are now on two networks.
- **Nothing a build or an update leaves behind keeps running.** The builder and the agent sweep every process they
  started, also one started in a new session (`setsid`), before and after each build or install, and the agent
  installs one update at a time across its three modes, so a Vulnerable install can't change Fixed's. The CDN takes
  an upload from the attacker box only.
- **The hotel Wi-Fi swaps an update.** `wifi.py` accepts Erik's laptop as a second client and answers its plain-HTTP
  `GET`s of the update feed from a swap file (`/opt/tools/wifi-swap.py <mode> <file> [--manifest] [--clear]`; a
  package swapped without `--manifest` removes the mode's earlier swapped manifest, so the lesson plays the same
  again within the swap's 10 minutes); HTTPS is
  still never touched, the laptop's capture is its own (`/tmp/wifi/agent.log`) and it holds at most 3 of the 8
  connections.
- **npm on the attacker box**, copied from the pinned Node image and configured for the public stand-in with a fake
  token, plus `cookie-json.py`, `nodeser.py` and the A08 payloads (`/opt/payloads/a08`, Fjordpay's scripts with the
  skimmer rendered into `~/a08/`).
- **The portal's preferences** (A08 `insecure-deserialization`): Account → Preferences sets the theme (Standard or
  High contrast, both light) and the invoice language.
- **A06 Vulnerable and Outdated Components: 4 lessons.** In each, Nordvik's own code is fine and the flaw is the
  version of a component it ships; the Fix diff is the version change. Each has Vulnerable, Naive fix (an upgrade
  that stops short, or a filter in front of the same old version) and Fixed modes, stack tests for every mode and
  rows in the browser table: `lodash-pollution` (the portal's settings import merges with lodash 4.17.4, so a
  `__proto__` key makes every customer an administrator; Naive's 4.17.10 refuses `__proto__` and falls to
  `constructor.prototype`; Fixed 4.17.21), `jquery-xss` (the shop's review deep link runs on jQuery 1.8.3; Naive's
  3.4.1 and a server-side validator stop the link, and Masato Kinugawa's review passes the validator and is rewritten
  live by `htmlPrefilter`; Fixed 3.7.1), `shellshock-cgi` (the Fjordstore NAS's status CGI runs on Bash 4.3 with no
  patches, so a `User-Agent` header is a command; Naive's 4.3.26 has the two September 2014 patches and falls to
  CVE-2014-6278; Fixed the image's Bash 5.2) and `imagemagick-file-read` (Account → Profile picture's thumbnails come
  from ImageMagick 7.1.0-49, which reads the file a PNG `profile` chunk names into the thumbnail; Naive strips tEXt
  chunks and a zTXt chunk does the same; Fixed 7.1.2-25). Every Fixed mode refuses every payload of its lesson
  (`test/stack/a06-fixed-matrix.test.ts`), and `test/stack/a06-pins.test.ts` checks every mode runs its pinned
  version. `log4shell` stays paused (docs/backlog.md).
- **The `a06` Compose profile and the converter.** `converter` (`targets/converter`, `10.68.0.17:4100` on `nordvik`
  only, no published port) is Nordvik's image service: two ImageMagick builds from checked sources, a PNG-only policy
  and the lab's bounds (512 KiB, 1024×1024, 5 s, two jobs at once). It answers conversions for the portal only
  (`CONVERTER_CLIENTS`). It is the first service behind a profile: start the stack with
  `docker compose --profile a06 up -d --build --wait` (or `COMPOSE_PROFILES=a06`) and stop it with
  `docker compose --profile a06 down` (a plain `down` leaves the converter running). Without the profile the
  ImageMagick lesson's Victim pane says "The image converter isn't running." with the command to start it, and every
  other lesson works as before. Lessons name such a service with the new front-matter key `needs:`.
- **The attacker's offline advisory snapshot.** `/opt/tools/vulncheck.py <url>` reads a page and its scripts from a
  lab target, finds the component versions they announce and matches them against `/opt/advisories/snapshot.json`
  (dated 2026-12-01; jQuery, lodash, Bash and ImageMagick only; CVE ids and version ranges, data, not code), one line
  per CVE. `/opt/tools/png-profile.py` makes the ImageMagick lesson's image and reads a thumbnail's profile.
- **Old components, pinned.** jQuery, Bash 4.3 (and patches 001 to 026) and ImageMagick are fetched in discarded build
  stages and checked against committed `SHA256SUMS` files; lodash comes from a lockfile per mode. The old Bash builds
  live under `/opt/bash-4.3.0` and `/opt/bash-4.3.26` and are run by the two CGI scripts only; `/bin/bash` stays the
  image's own. The lodash children run one process per mode under Node's permission model, so a polluted prototype
  stays in its mode.
- **Fixed: the guided stage types every `;` of a terminal command.** tmux ends a command at an argument that ends in
  `;`, so when the stage typed a command key by key, each `;` was lost and a Shellshock payload ran as a plain
  request. The attacker's keys service now sends a trailing `;` escaped. Plain Send and instant typing were not
  affected.
- **Fixed: a guided presentation starts with a clean terminal.** Every lesson shares one attacker terminal, so a
  lesson's stage showed the previous lesson's output. Now the first terminal step after the stage opens (or after
  a Reset) clears the terminal's prompt line, screen and history before it types; a stage without a terminal step
  never touches it, and a command still running is never interrupted (the terminal is then left as it is).
- **A05 Security Misconfiguration: 8 lessons.** Each is an ordinary Nordvik system deployed with the wrong setting,
  with Vulnerable, Naive fix and Fixed modes, stack tests for every mode and rows in the browser table:
  `default-credentials` (Fjordprint, the intranet's print server console, still has its factory accounts; HR's
  payslips are in its queue), `verbose-errors` (the portal's invoice search shows a development error page with
  the reporting database's URL, and `psql` reads every customer's open invoices with it), `debug-switch-user` (the
  shop's developer toolbar and its `?_switch_user=` make any customer the admin), `exposed-git` (the staff
  handbook's `.git` folder and backup archive give the editor's old, still valid password; the mode files are
  Apache configuration), `xxe-file-read` (Finance's e-invoice import resolves external entities and previews
  `/etc/passwd` and the payment run's SFTP settings), `public-bucket` (the shop's assets bucket lists itself and
  serves customers' shipping labels), `cors-reflect-origin` (the portal's account API echoes any origin with
  credentials, so the attacker's page reads Erik's refund account) and `clickjacking` (the portal sends no
  `frame-ancestors`, and the victim bot's real click on a prize game accepts Anna's request to see Erik's
  invoices). Every Fixed mode refuses every payload of its lesson (`test/stack/a05-fixed-matrix.test.ts`).
- **`storage`, Nordvik's object storage.** A new internal service (`targets/services/src/storage.ts`, the
  stand-ins' image) at `10.68.0.16:9000` on `nordvik`, with no published port: an S3-compatible stand-in with one
  read-only bucket per mode, bucket policies, one ACL grant and SigV4 signature checks, implementing only the
  requests the lessons make. The shop reaches it through its CDN path (`assets/`, the new `STORAGE_URL`); it is
  hardened like a target (read-only, no capabilities, non-root, 96 MB, 32 processes, an 8 KiB request head).
- **The attacker's new tools.** `git`, `git-dumper` (PyPI, in a venv of its own, every package pinned by version and hash), `psql`, the
  AWS CLI v2 with the attacker's own fake AWS account, `xmllint`, and the wordlist `a05-leftovers.txt`; pagers are
  off so no fence waits for a key. New collector pages: the CORS lesson's refund checks and the clickjacking
  lesson's prize games with their build views; the victim bot's new action `erik-plays-attacker-game` makes a real
  mouse click.
- **The portal's read-only reporting role** `portal_reports` (`REPORTS_DATABASE_URL`): it may read only the
  customers' names, email addresses and cities and the invoices' plain columns (no password hash, no `public_id`), has no
  `TEMP`, at most 10 connections (the invoice search's own pool takes 3, so a room's `psql` sessions leave it room)
  and a 5 s statement timeout. Like every database on `nordvik`, the attacker box can
  reach it; the lesson says a database should not be reachable from where users are.
- **A05 fixes.** The staff handbook's "Page not found" links back to the handbook from any address, and its pages
  have the handbook's own sidebar (no intranet Directory, no open page on the 404). The Overview's account widget
  also loads at `overview/`. Fixed `debug-switch-user`'s `?_switch_user` now means nothing (the page as without it)
  and its `_debug/` is the shop's plain 404, so neither tells an attacker a listener exists; the toolbar's strip no
  longer shows a fixed query count. A sharing request id past the database's integer is the portal's 404, not an
  error. The storage stand-in honours `max-keys`, `start-after`, `marker` and `continuation-token` as S3 does.
  gitleaks allows the lab's `DEMO-…-NOT-REAL` values only in a finding's own match, not the whole line.
- **Error answers keep their framing header.** The shop's and the portal's last error handler answer a body
  over the limit, an unknown charset or a failed query in plain text with the status's own words, as Express
  does, but keep the site's `frame-ancestors` (Express's own handler replaced it).

- **Stage fixes.** A terminal step types onto an empty prompt (leftover text is cleared first, and again when a
  run is stopped), and a command still running after 90 s ends its step as done with a note to press Ctrl+C
  before the next command, so Next moves on. A Reset clears only that tab's stills. Fjordpost Mail's sign-in page
  always shows its form, so a lesson's mailbox steps run again without a Reset. A session-only replay through the
  attacker's use-cookie page expires the lesson's other cookies, and `portal-login.py` keeps every lesson's session
  in a mode's shared jar.
- **Guided presentation stage.** The guided presentation is now a full-window dark stage that plays a lesson's
  attack like a simple slide deck. Each slide is one command: the narration says who acts (Victim, Attacker or the
  victim bot) and one live view shows at a time, the Victim pane or the terminal, with a short slide between them.
  A pointer travels along a curve and clicks; text is typed key by key at a human pace (about 9 keys a second,
  faster after the first 40 characters of a long text; a payload the lesson calls out with `copy:` is typed in full
  at the human pace) into the page's fields, the Victim pane's address bar and the terminal. A terminal step clicks
  the terminal, types the command and runs it, and `Esc` stops it before Enter; a victim-bot step shows a calm
  status line saying what the victim's browser is doing until the run ends. Each step pauses a moment after its
  action so the result is seen. The bar has the pills, `Step n / N`, a More menu (Reset and replay to here, Exit)
  and Back and Next; `Space` is Next and `Shift+R` asks for Reset and replay while the single-key shortcuts are on.
  The stage never changes the remembered pane layout, and a lesson whose attack has no terminal step never shows
  the terminal. A fill the page refuses no longer gets its button clicked.
- **The stage: one attack, then the fix.** The stage plays only the Demo's Vulnerable part, every step in order,
  then one static closing slide: under `THE FIX`, the lesson's Fix step in short (its first paragraph and its first
  list of points) on the left, and the real vulnerable → fixed diff, opened at its first code change, in large type,
  on the right. The pills are `1 Attack` and `2 Fix` (at 480 px and below the bar reads `Attack · n/N` or `Fix`);
  Reset and replay replays the attack's steps only. Naive fix and Fixed stay on the lesson page.
- **The stage says why.** Under each step's status line the narration explains, in grey, why the step is done and
  what its command or payload does, from the new optional `guide-<n>-why` front-matter key (at most 300
  characters) or else the first sentence or two of the lesson's paragraph after the fence. Every step of every
  A01, A03, A07 and A10 lesson has one. The dark margin around the stage's card is about a third of what it was.
- **Back shows the step as it was.** Back moves to the previous slide and shows its view as it looked when that
  step ended, as a still picture with a small *As it was* tag; nothing re-runs and nothing is undone. A terminal
  step's still is the pane's text in its colours (the keys service's read-only `{"screen": true}`, a
  `tmux capture-pane -p -e`, its last 64 KiB, served as `GET /api/terminal/screen`). A Victim step's still is the
  page itself: `frame.js` answers the new `nordvik:snapshot` (same sender rules as `nordvik:fill`) with its DOM and
  computed styles in a narrow grammar (no script, handler, URL, frame, object or image; a text field keeps what was
  typed, a masked one only bullets; at most 512 KiB), the presenter checks that grammar again (`POST
  /api/snapshot`, anything else refused whole), keeps it in memory under a random id (the newest per step, at most
  48, cleared by any Reset, never logged) and serves it at `/api/snapshot/<id>` to a same-origin frame only, with
  `Content-Security-Policy: sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:`, into an
  `<iframe sandbox="">`. The presenter's `frame-src` adds only that path of its own origin. A terminal step now ends
  when its command has ended (the keys service answers once the shell is back in front, at most 90 s, else the step
  says the command is still running), so its still holds the output and Reset and replay never types into a
  running program.
- **`G` opens the guided presentation** at any width, from any step of a lesson (from another step it goes to the
  Demo first). If projector mode is off it comes on for the stage only; the saved setting never changes. `G`
  follows the single-key shortcuts switch and does nothing while the stage is open. The About page's shortcut list
  names `G`, `Space` and `Shift+R`.
- **Stage cursors.** The stage's pointer is black with a white outline in both views, and the real mouse cursor is
  hidden on the stage except on the bottom bar. A transparent shield over the live view carries that, so manual
  clicks and scrolling inside the panes are off while the stage is open (`Esc` leaves it); the fix slide's diff
  still scrolls.
- **The stage fits every size and works with a screen reader.** Checked at 375, 768, 1024×768, 1280×800 and
  1920×1080 on every guided lesson: nothing scrolls sideways, the bar's controls and menu items are at least 44 px,
  and the card, the view and the bar keep clear of a notch and the home indicator (below 900 px the narration
  stacks above the view and scrolls inside its box). The narration is not a live region (a polite one announces
  each step and its outcome), the bot's status is shown empty and filled a frame later so it is announced, and a
  hidden tab no longer fails a terminal step. Under reduced motion the pointer jumps and the text appears at once.
- **Terminal type mode.** `POST /api/terminal/send` takes `{ "type": true }`: the attacker's keys service types a
  lesson's command key by key at the stage's pace and presses Enter, `{ "stop": true }` ends a run before Enter
  (also when it reaches the service before the command does), and a second send while one runs is a 409. The
  presenter allows it only for a command a lesson contains (anything else is a 400), and the service refuses to type
  while a program is in front of the login shell; it bounds a run on its own (one line, 4096 characters, about
  10.4 s). `nordvik:fill` takes bounded `delays` and `submitDelay` (at most 3000 ms for the first key and the button,
  1000 ms for each other key, 120 s in all).
- **The attacker terminal always fills its pane.** The largest open terminal now sets the shared window's size
  (tmux `window-size largest`): a second, smaller terminal (another tab, a phone, a test browser) no longer shrinks
  the presenter's terminal. A presenter tab in the background disconnects its terminal and reconnects when shown.

- **The A03 lessons, shorter and on screen.** Ten lessons now run in the Victim pane alone (error-based, UNION,
  second-order, reflected, DOM and filter-bypass XSS, the keylogger, and the three command injections). Error-based reads the
  hash's second half in the Track order page's own error box; UNION drops its schemata step; boolean-blind's Naive
  bypass is one idea (the backslash, with hex literals instead of quotes) and shows the SQL the shop builds;
  second-order walks to the back office in the Victim pane, Naive included; the XSS defacement reads `Shop moved:
  nordvik-outlet.example`; the keylogger's link says `Please sign in.` with a shorter handler on `document`, and the
  attacker signs in as Erik in the Victim pane. The keylogger, cookie theft's Naive parts and cmdi-blind's call back
  land on the collector's Callbacks page (`loot/oob`; the collector's `k.js` sends to `/oob/<mode>/`), and
  cmdi-blind's delay shows in the trace. Naive shows the plain attack refused on screen before each bypass, and most
  Fixed parts have their own fences.
- **The A01 lessons, shorter and on screen.** The A01 sign-ins on the attacker box are one `portal-login.py` line.
  The seed fixes every invoice's UUID and gives Anna a second open invoice (`NV-2021-0205`). idor-uuid-leak,
  missing-function-check and path-traversal-filter run in the Victim pane alone: Erik's seeded UUID, `menu.js` and
  the export, the refusal pages, and a new runbook, Guest Wi-Fi, whose link shows the double encoding (`%2520`).
  horizontal-password and mass-assignment land with a sign-in in the Victim pane; vertical-admin-api shows
  `portal.js` there and needs no reset between parts; forced-browsing keeps only `ffuf` in the terminal. In
  csrf-token-unchecked Anna reads Erik's invoices on her own Shared with you page, and the victim bot is Erik on
  Naive; csrf-get and open-redirect keep one victim-bot run each, and csrf-auto-post states its reset once. The back
  office's open invoices show four rows and "And N more". Terminal fences drop from 84 to 41.
- **The A07 lessons, shorter and on screen.** Password spraying now comes second, after the brute-force lesson, and
  credential stuffing third. Fjordpost Mail opens in the Victim pane (`victim-mail`) for Sofia's breach notice,
  Anna's reset link and Erik's sign-in code. New attacker tools, each short enough to `cat`: `stuff-portal.py` (the
  Naive stuffing loop), and `reset-recipe.py`, `reset-guess.py` and `reset-sandwich.py` for the reset lesson, which
  drops from 23 terminal fences to 6 and ends on Erik's invoices. `portal-login.py` gains `--remember`.
  session-fixation and session-id-in-url plant the attacker's id in the Victim pane, have the victim bot sign in,
  and open the victim's page there; session-logout replays Anna's session, then the whole jar, after she signs out
  (a new session clears an old remember-me stash); mfa-step-skipped's Vulnerable and Naive run in the Victim pane alone. brute-force ends
  Fixed on Linnea's locked page; spraying loses the single-account reruns; the timing lesson draws its means as
  bars. Henrik's intranet password is now `Fjord-Admin-2019`. Terminal fences drop from 96 to 57.
- **The A10 lessons, shorter and on screen.** Every What step opens with the lesson's network diagram (at most
  `min(26rem, 52vh)` tall, so the first paragraph stays on an 800 px screen in projector mode; the routes not taken
  are a darker grey, and ssrf-redirect numbers its two hops). Terminal fences drop from 96 to 8: five lessons run in
  the Victim pane alone, and the trace's hop lines replace the curl greps. Nordvik Ops's description is now `Deploy
  token … · 5 customers · 3 open cases`, so the preview card's second line is the token; the Company logo box is
  twelve lines tall under "Victim only" and on the stage (what fits in the split pane), and puts each NUL-separated
  variable of `/proc/self/environ` on a line of its own. The blind callback lands on the Callbacks page in the
  Victim pane. New attacker tools: `sweep.py hosts|ports <mode>` (the port scan's ffuf runs, four at a time,
  `host:port  live` lines and a count) and `gopher-url.py '<redis command>' …` (the gopher URL, ending with `QUIT`;
  it sends nothing). Naive shows the plain attack refused before each bypass; Fixed shows one refusal and the
  feature still working.
- **Every lesson fits the Demo budget.** A unit test counts every lesson's Demo fences: at most 18 in all and 10
  distinct (the same fence for another mode counts once). No lesson is exempt.

- **Diagrams in lessons.** A lesson can show a network diagram: a self-hosted SVG under `/img/diagrams/`, with alt
  text, on a white card in both themes. Any other image source makes the presenter refuse to start. Eight A10
  diagrams draw Nordvik's SSRF network (portal, fetch worker, backend, imds, internet) with each lesson's path in the
  accent colour.
- **The attacker's callbacks in the Victim pane.** A lesson's `attacker-web` fence `loot/oob` opens the collector's
  new *Callbacks* page for the current mode in the Victim pane: the last 20 out-of-band requests to `/oob/<mode>/`
  (time, method, path, caller, the `Authorization` header highlighted, `User-Agent`), newest first, refreshed every
  3 seconds. The gateway lets the presenter frame `/loot/oob/<mode>` only (an anchored location); the Loot page and
  the log still can't be framed.
- **Fjordpost Mail in the Victim pane.** A lesson's new `victim-mail` fence (one of the five `@nordvik.example`
  mailboxes) gets Open in Victim, which opens that customer's mailbox sign-in in the Victim pane; the address bar
  follows it. The gateway publishes the mail on its own loopback port, `MAIL_PORT` (default 8092), framed by the
  presenter only; the attacker box still reads it directly. The inbox lists messages like a mail app (the newest
  open, the rest one line each) so ten fit the pane. The mailbox passwords are new, realistic demo values (Anna's is
  `lingon-sylt-12`).
- **Trace lines that show the server side.** A fetch row in the trace strip carries a "server-side request" badge,
  and its line says who sent the request, to which address and network, through which redirects and how long it
  took (`fetch worker → 10.69.0.20:80 (backend): curl GET … → 200 text/html, 2.1 KB, 4 ms`). The intranet's command
  lessons (`cmdi-append`, `cmdi-blind`) add `finished after 3.0 s (exit status 0)` after every command, so a sleep
  payload shows its delay; `cmdi-append`'s Vulnerable and Naive run the command with `exec()` (the lesson quotes it)
  to get the exit status.
- **A stolen session in the Victim pane (A03, A07).** The collector's `phish/use-cookie-<variant>` pages now also
  serve `nosqli-login-bypass` and `xss-cookie-theft` (the shop's origin; the Club's cookie sits on `<mode>/club`),
  `session-logout` (two cookies, session and remember-me, one stash each) and `mfa-code-brute-force`, so those
  lessons end on the target's own page (Anna's Club, the admin's back office, Anna's invoices, Erik's invoices). A
  stashed value is at most 1024 characters. The attacker gets `SHOP_PORT` for the shop's origin.
- **Attacker box: sign-in helpers and fewer tells.** `/opt/tools/portal-login.py <variant>/<mode> <customer>
  <secret>` signs in to a lesson's portal page, keeps the session in `~/<mode>.jar` and prints one line;
  `/opt/tools/jar-cookie.py <jar> [name]` prints a cookie from a jar as `name=value`. A new shell prints no Kali
  login banner; the CSRF decoy pages are laid out one attribute per line, the collector strips the repo's scan
  markers from what it serves, and the CSRF lessons show a page's attack element with `curl … | grep -A<n>`.
- **The targets fit the Victim pane in projector mode too.** At 1280×800 projector mode leaves the pane about 220 px
  tall, and the sign-in pages, the CSRF decoys and the look-alike ran up to 13 px over it. In a frame that short the
  shop, the portal and the intranet now take a base size down to 10 px and the decoys a size smaller; every fit row
  of the browser tests now runs in both layouts.
- **A `victim-mail` fence says what it does** ("Open the mailbox in the Victim pane") instead of the generic
  "Command".
- **Safari no longer offers "Enable Password AutoFill" over the targets' sign-ins.** Safari treated a text field
  with `-webkit-text-security` as a password field and ignores `autocomplete="off"`. Passwords are still text fields
  drawn as dots, now by a small font (`vendor/fonts/nordvik-dots.woff`) in the shop, the portal, the intranet,
  Fjordpost Mail and the attacker's look-alike sign-in. Every "Username" label (shop, portal, Try it console,
  look-alike, reset, sign-up) now says "Customer name". Field names and the QUIET attributes are unchanged.

- **A02 final fixes.** Fixed `random-share-link` no longer writes the share token to the trace; Fixed `ecb-prefs-cookie`
  takes the back-office role from the session, never the cookie; Fixed portal POSTs need the portal's exact `Origin` (a
  missing one is a 403); Fixed password hashing uses the async `argon2` (no blocked event loop); the use-cookie stash is
  kept per lesson and mode (`phish/use-cookie-<variant>/<mode>`); the portal refuses to start its TLS listeners (and
  `/healthz` answers 503) when its lab certificate has expired or ends within 7 days; a Wi-Fi Chromium whose close hangs is
  killed; a missing content directory is a clear error; a replaced guided fill ends quietly; the A03 UNION lesson names
  the `nordvik_a02` schema its database list now shows.

- **A02 Cryptographic Failures: 9 lessons** (see the README's lessons table), each with Vulnerable, Naive fix and
  Fixed modes, stack and browser tests, and a matrix that crosses every lesson's forgery with every Fixed
  (about 2 350 forged tokens, cookies, links and hashes, none accepted). On the portal: `cleartext-login`,
  `ecb-prefs-cookie`, `jwt-alg-none`, `jwt-weak-secret`, `random-share-link` and `token-in-localstorage`; on the
  shop: `md5-unsalted`, `sha1-static-salt` and `key-in-bundle`. It also adds:
  - **The hotel Wi-Fi proxy.** `attacker/wifi.py` is the attacker's logging proxy on its `nordvik` address (`:3128`).
    Erik's victim action `erik-signs-in-on-wifi` points a Chromium at it, so his traffic to
    `portal.nordvik.example` arrives on the attacker's own interface and is written to the capture. It is a proxy
    and not `tcpdump` because the attacker's shell has no effective `NET_RAW` (real `tcpdump` is an owner decision).
    It accepts only the victim, forwards only to the portal's ports 80 and 443 after checking the name resolves to
    the portal's address, tunnels HTTPS as ciphertext (no certificate, no key), and is bounded (8 connections,
    a 10 s idle timeout, a 64 KiB request head, a capture capped at 4 MiB).
  - **The portal's TLS face.** The portal answers as `portal.nordvik.example` on :80 and :443 (`PORTAL_TLS_BIND`),
    with a certificate from a lab CA made in a discarded image build stage (its key is in no shipped layer);
    the victim trusts that CA only for a Wi-Fi run, fetched from the portal.
  - **Victim bot.** Chromium with a proxy and an NSS database that trusts the lab CA for one run (`erik-signs-in-on-wifi`),
    plus `erik-shares-invoice` and `erik-opens-help-link`; loopback stays proxied, certutil calls are bounded,
    and a hung browser close is abandoned.
  - **The shop's password rows.** A new MySQL schema `nordvik_a02` holds `password_store` (a row per account and per
    `<variant>/<mode>`), filled at every shop start by each mode's own hash code from nine demo accounts (the eight
    shop users and a stock-room account sharing Maja's password); A03's UNION lesson's table list is unchanged.
    Seeding is transactional and failure-tolerant.
  - **Portal plumbing.** The token API (`api/v2/token`, `invoices`, `admin/customers`), the Try it console, the
    preferences page, share links (token of 4 or more hex digits, capped per customer under a database lock), the
    app page and the help page; the sign-in and Overview seams that let a lesson choose its own session
    handling; preference and share POSTs accept a missing `Origin` and refuse a foreign one.
  - **Attacker box.** Kali's `john` (jumbo; no `hashcat`) and `z3`, the helpers in `/opt/tools` (`john-dump.py`,
    `hash-speed.py`, `ecb-blocks.py`, `jwt.py`, `v8-random.py`, `club-sign.py`, `use-cookie.py`), the wordlists
    `a02-passwords.txt`, `a02-salts.txt`, `a02-jwt-secrets.txt` and `/opt/wordlists/hex4.txt` (made in the image build).
    Lessons never build bytes by hand: the helpers take plain words.
  - **Settings:** `WIFI_BIND`, `WIFI_CLIENTS`, `WIFI_UPSTREAM`, `WIFI_UPSTREAM_IP` (the proxy) and `PORTAL_TLS_BIND`,
    set by Compose; there is no new published port and no new network.
  - **Docs and standards:** SECURITY.md covers the proxy, the lab CA and its build cache, the victim's run-time trust and
    the CA-fetch waiver; `.claude-standards` lists every vulnerable file and the `key-in-bundle` shared sign-in
    exception; `docs/backlog.md` lists owner decisions O1 to O6 and the A02 leftovers.

- **A02 lesson `token-in-localstorage` (Cryptographic Failures): an API token any script can read.** The Nordvik
  app (beta) keeps its API token in `localStorage`. The help page's DOM XSS (the vector in all three parts, not the
  lesson) lets a help link sent to Erik post his token to the collector; the attacker stashes it and the Try it
  console lists Erik's invoices with it. Naive moves the token to `sessionStorage`: the `localStorage` link finds
  `null`, the `sessionStorage` link finds the token. Fixed keeps it in an `HttpOnly; SameSite=Strict` cookie the
  script cannot see and the API takes from the cookie alone, so the console shows `Not a JSON Web Token` and a 401.
  The Recap says plainly that an XSS can still act inside the open page and that `HttpOnly` is not an XSS fix.

- **A02 lesson `random-share-link` (Cryptographic Failures): share links from a predictable generator.** "Share
  with your accountant" makes a public link to one invoice. Vulnerable's token is `Math.random()`: Anna shares her
  own invoice five times, `v8-random.py` solves the generator's state and prints Erik's next link before he
  shares, the trace strip then shows his real link with the same token, and the attacker's page opens his shared
  invoice in the Victim pane. Naive uses `crypto.randomBytes` but only 2 bytes: nothing to predict, and `ffuf`
  tries all 65 536 links and finds his in seconds. Fixed uses 16 random bytes, keeps only their SHA-256 and lets a
  link expire after 7 days. Share links are now capped per customer rather than per lesson mode, under a database
  lock. `v8-random.py` says `no state found` for tokens that cannot be `Math.random()`, and `mt-clone.py` is gone.

- **A02 lesson `jwt-weak-secret` (Cryptographic Failures): a signing secret from a wordlist.** The portal's HS256
  token API signs with `nordvik2021`; Anna takes her own token, `jwt.py john` writes it in John's format, John finds
  the secret in `a02-jwt-secrets.txt`, and a token signed with it and `role=admin` opens the customer table in the
  Try it console. Naive swaps in a longer secret copied from a tutorial (`your-256-bit-secret`, jwt.io's sample): the
  old token is refused, and John finds the new one in the same list. Fixed signs ES256 under a key pair made at
  start and publishes only the public JWKS, so `jwt.py john` answers that there is no shared secret to crack.
  `jwt.py john` now refuses any token that is not HS256, and the console's tables are a little more compact.

- **A02 lesson `jwt-alg-none` (Cryptographic Failures): a token that says it needs no signature.** The portal's
  token API reads the token's own header to pick how it is checked. Vulnerable has a check for `none` that
  accepts anything, so Anna writes an unsigned token for `erik.lund` (`jwt.py forge --alg none`) and the Try it
  console shows Erik's invoices in the portal's table; Naive refuses `none` but looks the check up lower-cased,
  so `None` still passes; Fixed verifies with `jose` and an explicit `algorithms` list, the issuer, the audience
  and the clock, and still signs in Anna normally. The Recap names algorithm confusion as the next trap. The Try it
  console was re-laid out to fit the Victim pane with its answer table showing, and its token field has a name
  so the guided presentation can type into it.

- **Guided presentation.** In projector mode, a lesson's Demo step has a *Guided presentation* button: Next runs
  one Demo command at a time through the lesson's own controls while a pointer shows which control it uses, Back
  shows the previous step without undoing anything, and *Reset and replay to here* resets the lab and replays the
  steps before the shown one. A `victim` step types its text into the named field of the page in the Victim pane
  (`nordvik:fill` in `frame.js`, accepted only from the presenter's exact origin and only into that field), so a
  whole Demo runs without a manual paste. Every lesson's `victim` fences name their field
  (`guide-<n>-field`, `guide-<n>-submit`, checked when the presenter starts); sqli-auth-bypass, sqli-second-order,
  nosqli-login-bypass, xss-stored, xss-filter-bypass and the two user-enumeration lessons gained the fences for
  their forms' other required fields, user-enum-messages a link to *Forgot your password?*, and every A10 lesson a
  sign-in at the start of Naive fix and Fixed (each mode has its own sessions). Closing the guide mid-step stops
  the step or the replay there (the page stops typing and submits nothing); each step's outcome is announced; a
  page that never loads fails the step; *Reset and replay* during a running reset says so instead of queueing.
  A lesson's `copy: <n>` names the payload `C` copies on the Demo (nosqli-login-bypass, xss-stored,
  xss-filter-bypass and the A10 lessons, whose first `victim` fence is a sign-in).

- **Micro-animations**, short (120 to 300 ms) and decorative: the action always happens at once, and all of
  them are off under reduced motion. The home page's category cards and a category's lesson rows rise in once,
  one after another; a live card's icon lifts and a lesson row's title leans in on hover and keyboard focus;
  the hero's fjord line draws in. On a lesson, each step's content comes in, the current step's number pops,
  and the chosen mode's pill comes in. Command buttons press in; a success (Copied, Sent) pops the check mark,
  and a failure (Not sent, Not opened) shakes the button and no longer shows a check mark. The Reset
  confirmation pops in. A new trace row slides in with a short glow. While the presenter loads a page into the
  Victim pane (mode switch, Open in Victim, an attacker page, Reset), a thin bar runs under its head
  (`client/frame-progress.ts`).

- **Severity stars on every lesson.** Each lesson's front matter now carries `severity` (1 to 5, required; the
  presenter refuses to start on a missing or out-of-range value) and a one-line `severity_reason`. The category
  page shows five yellow star slots under each row's CWE, as many filled as the rating (empty ones a 3:1
  outline), and the lesson header shows them with the reason as text (in projector mode's top bar, the stars,
  with the reason for screen readers and in the tooltip). They are one image for screen readers ("Severity 4
  of 5: …"). The filled stars pop in one after another when the row comes into view (`client/severity.ts`),
  and not at all under reduced motion. All 48 lessons are rated.

- **Renamed the app to The Broken Lab; the OWASP Top 10 (2021) lab is its first lab.** The top bar (also in
  projector mode), the page titles ("… · The Broken Lab"), the footer, the About page and the home page's hero
  now name the app. The home page has one section per lab from a small registry (`presenter/src/catalog/labs.ts`):
  "OWASP Top 10 lab", "2021 edition", above its ten categories, and a quiet "More labs are on the way." note
  under it until a second lab exists. Each lab owns its categories and their "Read about it" link; a content
  folder that no lab lists stops the presenter at start instead of being hidden. The nav's "Categories" is now
  "Labs", like the home page's title, and a category page's crumb leads back to its lab. Every URL (`/c/A01`,
  `/v/<variant>`) is unchanged.

- **Projector mode lays a lesson out for the room.** At 900 px and wider, the lesson's header (category,
  vulnerability, title, CWE and cheat sheet links) moves into the fixed top bar beside the brand, cut with an
  ellipsis when long (hover it, or focus it or one of its links, for the whole title; focus stays put when
  `P` moves the header). The Victim/Attacker column is fixed from the bar's bottom edge to the bottom of the
  window and never scrolls; only the left column (steps, instructions, code, diff) scrolls, and the page itself
  doesn't. The bar's links keep 44 px targets inside the bar, the five steps fit on one line from 1280 px, and
  the panes' chrome is a little tighter, so both frames keep more height than before. Narrow windows and the
  normal mode keep their layout. The pane
  layout buttons now wrap instead of running off a phone-width screen in projector mode.

- **A02 lesson `key-in-bundle` (Cryptographic Failures): the Club's signing key is in the script everyone
  downloads.** The shop's Nordvik Club adds points with requests signed by an HMAC key. Vulnerable ships the
  key in the Club app's script (`club/app.js` shows it in the Victim pane), so signing a 100 000-point grant
  takes Anna's Club page to Gold; Naive takes it out of the script but serves it from `api/club/config` to
  any signed-in member; Fixed has no client key, and only staff may change points (403 for a member, key or
  not). The Club page shows a member's base points plus the mode's own grants. The lesson's three parts share
  one shop sign-in in the Victim pane (a cookie path and session store shared by the variant's modes).

- **A02 lesson `ecb-prefs-cookie` (Cryptographic Failures): cookie blocks cut and pasted into the back
  office.** The portal's preferences cookie holds the display name, the language and the role, and the back
  office trusts the role. Vulnerable seals it with AES-128-ECB: a 32-letter name shows two identical blocks,
  and two saved names splice into `role=admin`, which opens the back office in the Victim pane. Naive uses
  AES-128-CBC with a random IV, which stops the splice but not a bit flip (the back office greets Anna by a
  garbled name); Fixed seals with AES-256-GCM, so any change gives the default preferences. The portal's back
  office can now greet by a lesson's display name, and the lesson's Overview greets from the cookie.

- **A02 lesson `sha1-static-salt` (Cryptographic Failures): one salt for everyone, then too few rounds.**
  Vulnerable stores `sha1("nordvik" + password)`: Anna's own row (the attacker knows her password) gives the
  salt away to John's `dynamic_24` and a 30-word list, and `dynamic_25` with that salt cracks six of nine
  accounts. Naive moves to PBKDF2-HMAC-SHA1 with 1000 rounds and the same salt, which stops the SHA-1
  attack but not `pbkdf2-hmac-sha1`; Fixed is argon2id over a pepper, with `hash-speed.py` measuring why
  (MD5 and SHA-1 against PBKDF2-1000 against argon2id, per core).

- **A02 lesson `md5-unsalted` (Cryptographic Failures): the shop's password table cracked with John.** The
  dump comes from A03's UNION search (mounted in every mode) and shows in the shop's own results table.
  Vulnerable stores `md5(password)`, so Maja's and the stock room's rows are equal and a 100-word list
  cracks six of nine accounts in a second; Naive adds a random salt per row, which stops `raw-md5` but not
  `dynamic_4`; Fixed is argon2id (19 MiB, 2 passes, 1 lane, a 16-byte salt per row, PHC strings) over an
  HMAC with a pepper that exists only in the shop's memory, compared with `timingSafeEqual`. John runs on one
  core and the lesson quotes the speed it prints.

- **A02 lesson `cleartext-login` (Cryptographic Failures): Erik signs in from the hotel Wi-Fi.** The attacker
  reads the hotel proxy's capture. Vulnerable is plain HTTP, so the password crosses the Wi-Fi; Naive posts only
  the sign-in form to HTTPS, so the password is gone from the capture but the cookie (no `Secure`) is not, and
  the attacker opens Erik's Overview with it in the Victim pane; Fixed answers plain HTTP with a `308` (or a
  `403` for a POST, before any body is read), sends HSTS and sets a `Secure; HttpOnly` cookie. New Overview
  page on the portal for the lesson, and the sign-in form's address can now be set per request.

- **A02 groundwork: the portal's second face.** The portal also answers as `portal.nordvik.example` on the
  nordvik network: HTTP on :80 and HTTPS on :443 (`PORTAL_TLS_BIND`, parsed like `PORTAL_BIND`: no default, no
  wildcard). Its certificate comes from a lab CA ("Nordvik Demo Root CA (NOT REAL)") made at image build; the
  CA key stays in the discarded build stage, and `GET /__tls/ca.crt` serves the CA certificate. Its backend
  address still serves nothing.

- **A02 attacker landing tools.** The collector's `phish/use-cookie-<variant>/<mode>` page sets a cookie the attacker
  stashed with `use-cookie.py` (accepted only from the attacker's own shell, one entry per lesson and mode, kept ten
  minutes, the value never logged) on the lesson mode's path and 303s to the target's page; it sits under the
  existing `/phish/` framing rules. New helpers in `/opt/tools` hide the byte formats: `ecb-blocks.py` now
  shows repeated blocks (`split`), reads a cookie jar (`cookie`) and flips CBC blocks by plain words
  (`flip --from --to`), plus `john-dump.py`, `hash-speed.py`, `jwt.py` and `club-sign.py`; the image builds
  `/opt/wordlists/hex4.txt` (65 536 lines).

- **A10 fix wave** (from the whole-branch review): the portal refuses to start on an unset, empty, wildcard
  or unparsable `PORTAL_BIND` (no `0.0.0.0` default); the fetch worker refuses to start without
  `LEDGERLY_API_KEY`; a fetch that gave up while queued for a worker slot leaves the queue and never connects
  later; Fixed's `ssrf-redirect` answers "That link redirects too many times." past three redirects (and
  "That link redirects somewhere we cannot preview." for a Location that is no URL), not the allowlist text;
  the service notice is cut without splitting a surrogate pair; SECURITY.md lists the host files the worker's
  `file://` reads on Vulnerable; `a10-containment` asserts the attacker's shell has no usable capability.

- **A10 Server-Side Request Forgery: 8 lessons** on the customer portal, each with Vulnerable, Naive fix and
  Fixed modes, stack tests, a browser row and a matrix that runs 100 URLs against each Fixed (`ssrf-link-preview`,
  `ssrf-cloud-metadata`, `ssrf-port-scan`, `ssrf-blind-callback`, `ssrf-ip-encoding`, `ssrf-redirect`,
  `ssrf-file-read`, `ssrf-gopher-redis`; the entries below say what each one shows). New services, none with
  a published port, all hardened and resettable like targets:
  - **`fetcher`, Nordvik's fetch worker** (`targets/fetcher`): does the portal's previews, logo imports,
    webhook tests and invoice imports. It is on the new `backend`, `imds` and `internet` networks only,
    never on `nordvik`, so it cannot reach the presenter or the attacker's shell; it posts no trace events
    and returns its lines for the portal to post. `safeFetch` is the one hop loop every Fixed mode uses
    (3 hops, default port only, one time budget, allowlist, cross-origin redirects drop the caller's headers).
    In the Vulnerable and Naive modes curl runs with the lab's bounds (`--globoff`, time, size and
    concurrency limits, an environment allowlist).
  - **`ops` (Nordvik Ops, `admin.nordvik.internal`), `metadata` (`169.254.169.254`) and `partner`** (the
    third parties' sites on the stand-in internet, `198.51.100.80`) in one image (`targets/services`).
  - **`redis`** (the portal's cache, `cache.nordvik.internal`): 7.4 with an ACL that removes `CONFIG`,
    `MODULE`, `REPLICAOF`, `SAVE` and scripting.
  - **Three internal networks:** `backend` (`10.69.0.0/24`), `imds` (`169.254.169.0/24`) and `internet`
    (`198.51.100.0/24`, TEST-NET-2, where the attacker box is the "public server" with a second collector
    listener that answers `/oob/` only). IPv4 forwarding is off on every multi-homed container, and static
    and runtime containment tests cover every new network and service.
  - **Settings:** `FETCHER_LISTEN`, `FETCHER_CLIENTS`, `FETCHER_URL`, `REDIS_URL`, `LEDGERLY_API_KEY`,
    `CACHE_URL`, `PORTAL_BIND` and `COLLECTOR_PUBLIC_BIND` (README, internal settings).
  - **Known costs:** the guard blocks every documentation range except TEST-NET-2; the gopher lesson can
    write any Redis key on Vulnerable and Naive (reset before the next A10 lesson); an egress proxy as a
    second layer is not buildable without `NET_ADMIN` (SECURITY.md, docs/backlog.md).
- **A10 eighth lesson: `ssrf-gopher-redis`** (`content/A10/protocol-smuggling/gopher-redis.md`). The webhook test
  hands the endpoint to curl with every protocol on and now shows the first 2 KB of the answer, so
  `gopher://cache.nordvik.internal:6379/_...` sends Redis commands (`SCAN`, `GET ops:deploy-token`, and a `SET` of
  the portal's service notice, which its real sign-in page then shows, escaped, to every customer). Naive refuses a
  lower-case scheme list, and `GOPHER://` passes; fixed is the shared allowlist fetch, which refuses both before any
  I/O. Redis's ACL (no `CONFIG`, `MODULE`, `REPLICAOF`, `SAVE`, scripting) is unchanged: the lesson names what an
  unhardened Redis allows in prose only, and a stack test proves `CONFIG SET dir` answers `-NOPERM`. The portal's
  webhook page says "answered without an HTTP status" for a non-HTTP answer, and the service-notice banner is more
  compact so the sign-in page still fits the Victim pane.
- **A10 seventh lesson: `ssrf-file-read`** (`content/A10/local-files/file-scheme.md`). The logo import hands the
  link to curl, which speaks `file://`: `file:///etc/passwd` and `file:///proc/self/environ` (the worker's
  environment, with the fake Ledgerly API key) appear on the logo page. Naive requires the link to end in an
  image extension, and `#.png` satisfies it while curl drops the fragment; fixed is the shared allowlist fetch,
  which refuses `file:` before any I/O. The Recap adds curl's `--proto =http,https` as a cheap extra layer. The
  worker's curl now runs in the worker's own environment (PATH and the variables the worker declares: an allowlist).
- **A10 sixth lesson: `ssrf-redirect`** (`content/A10/filter-bypass/open-redirect.md`). Naive checks the first
  link's address properly (resolve, refuse private, loopback and link-local), but curl follows redirects, and
  Fjallgear's forum has an open redirect (`/out?url=`), so a public, allowed link ends at the metadata service
  and the card shows the access keys; fixed checks every hop through `safe-fetch.ts` and answers a refused hop
  with "That link redirects to an address we do not preview." (`safe-fetch.ts` refusals now say which hop).
- **A10 fifth lesson: `ssrf-ip-encoding`** (`content/A10/filter-bypass/`). A regular expression over the preview
  link refuses `127.`, `10.` and the other dotted private ranges, but curl reads numbers: `2130706433`,
  `0x7f000001` and `0177.0.0.1` are all `127.0.0.1` and reach the worker's loopback status page and its
  Ledgerly key; the pattern's `\[` branch keeps the IPv6 forms out of naive; fixed parses the link first and
  decides on the parsed host name through `safe-fetch.ts`, so every spelling shows as `127.0.0.1` in the trace.
- **A10 fourth lesson: `ssrf-blind-callback`** (`content/A10/blind-ssrf/`). The portal's invoice import
  answers "Thanks" whatever the link is and fetches later with the Ledgerly API key, so a link to the
  attacker's collector (`198.51.100.20:8000/oob/…`) delivers the key out of band; naive requires the prefix
  `http://invoices.ledgerly.example`, which `user@host` keeps; fixed refuses both links at once and sends the
  key only to the pinned invoice host. The worker keeps a bounded store of finished fetches (`jobs.ts`) and the
  portal collects their trace lines after the page has gone out, so the presenter shows the outgoing request
  although the page is blind. `safe-fetch.ts` drops a request's headers and body on a redirect to another
  origin and names the real method in its trace.
- **A10 third lesson: `ssrf-port-scan`** (`content/A10/port-scanning/`). The portal's webhook test reports
  what happened (status, address and port, curl's error), so `ffuf` through it finds the four live hosts of
  the backend network and then Ops, Redis and the fetch worker by their ports; naive hides the text but
  still says delivered or not, which maps every HTTP service; fixed sends only to the registered Ledgerly
  hook, with one refusal text for everything else, and `safe-fetch.ts` takes a POST request in its policy.
- **A10 second lesson: `ssrf-cloud-metadata`** (`content/A10/cloud-metadata/`). The portal's logo import
  says what came back when a link is not an image, so `http://169.254.169.254/latest/meta-data/iam/…`
  shows the worker's role and its fake credentials; naive refuses the address string and the metadata
  service's second name, `instance-data`, gets past it; fixed allows two sites through `safe-fetch.ts`
  and accepts an image only when its bytes and its content type name the same type.
- **A10 Server-Side Request Forgery, first lesson: `ssrf-link-preview`** (`content/A10/internal-services/`).
  A link pasted into a portal message is previewed by the fetch worker from inside Nordvik's network, so
  `http://admin.nordvik.internal/` previews the Ops console and its deploy token; naive refuses `.internal`
  names and a trailing dot gets past it; fixed allows two sites through `safe-fetch.ts`, the shared hop loop
  for every later Fixed mode. The Messages page puts the preview card beside the form so it fits the Victim pane.
- **A07 Identification and Authentication Failures: 11 lessons**, each with Vulnerable, Naive fix and
  Fixed modes and its stack and browser tests. On the intranet's staff single sign-on: `brute-force-hydra`
  (`hydra` guesses a staff password; the naive limit trusts `X-Forwarded-For`), `password-spraying` (one
  common password against every staff account; the naive limit counts per account only, so a spray never
  trips it) and `session-fixation` (the attacker tosses a session id into Henrik's browser; naive's strict
  mode still accepts an id the intranet issued to the attacker). On the customer portal:
  `credential-stuffing` (a list leaked by another site, replayed with `hydra`; the naive form token is handed
  to anyone who loads the form), `user-enum-messages` (the sign-in and the reset form say who has an
  account; the naive fix fixes only the sign-in), `user-enum-timing` (a wrong password is slower for a real
  customer; the naive random delay averages out), `session-logout` (sign-out leaves the session and the
  remember-me token alive), `session-id-in-url` (the session id in the address; naive still keeps an id the
  portal issued to the attacker), `predictable-reset-token` (a reset link built from the clock; naive's
  milliseconds are pinned by two requests around the victim's), `mfa-code-brute-force` (a three-digit
  emailed code with no guess limit; naive counts per sign-in and keeps the code) and `mfa-step-skipped`
  (the pages work after the password alone).
- **A new `mail` service** (Fjordpost Mail, `10.68.0.15:8025` on `nordvik`, no published port): the customers'
  mail provider, with one mailbox per customer and its own sign-in. It takes mail only from the portal,
  which mails only a customer's stored address, and Reset empties it (`resetWith` `postgres` and `mail`).
  It is fully hardened and covered by the containment tests.
- **Intranet staff single sign-on** (`targets/intranet/src/sso.php`): PHP sessions, started lazily and per
  mode, and bounded failure counters (hashed keys, 50 per key, 500 tracked non-staff keys, the twelve staff
  always tracked, atomic reserve and release).
- **Attacker box:** `hydra` (lessons always decide success with `S=Location`), self-authored wordlists
  (staff names, customers, a leaked list, passwords, codes, forwarded-for values) and four session-fixation
  pages on the collector.
- **Victim bot:** Henrik (intranet staff), `erik-follows-attacker-link` and `henrik-follows-attacker-link`,
  and a forwarder for `127.0.0.1:<INTRANET_PORT>`.
- **Portal plumbing:** sign-in and gate seams, `Portal.admitted`, session transport in the URL, the reset mail
  sent after the answer (a client that leaves early still gets it) and sign-in codes masked in the trace.
  The shared password check runs bcrypt for every name (a dummy hash for strangers), so a Fixed sign-in
  costs the same for a stranger as for a wrong password; the reset's code step gives one answer, "That
  code is wrong or has expired.", whether the code is wrong, expired or was never asked for; a reset
  code works only in the lesson mode that issued it, while the cap on codes counts every mode; every
  password change also deletes the customer's remember-me tokens in every mode (and fails with an error
  if it can't); a sign-in that fails half-way leaves no session behind.
- **Limits:** `mfa-step-skipped` Fixed caps sign-in codes at three per customer in 15 minutes, like
  `mfa-code-brute-force` Fixed; `predictable-reset-token` caps live reset links at three per customer in
  15 minutes in every mode.
- **Tests:** `resetA07Portal` for the A07 stack tests, and the stack lock convention (run stack tests one
  at a time, one agent or session at a time).

- **A01 Broken Access Control: 13 lessons**, each with Vulnerable, Naive fix and Fixed modes and its
  stack and browser tests. On the customer portal: `idor-invoice-id` (the invoice page and its print
  view; the naive owner check is on the page only), `idor-uuid-leak` (the invoice API lists every UUID),
  `horizontal-password` (a hidden `customer` field), `vertical-admin-api` (Mark paid checks only the
  sign-in; the naive path guard is case-sensitive), `missing-function-check` (the Customer export is
  hidden by `menu.js` only), `forced-browsing` (unlinked monthly reports, found with `ffuf`),
  `mass-assignment` (`role` in the profile update; naive's filter falls to `ROLE`), `csrf-get`,
  `csrf-auto-post`, `csrf-token-unchecked` and `open-redirect` (the sign-in's `next`, to a phishing
  look-alike). On the intranet: `path-traversal` (HR's Policies) and `path-traversal-filter` (IT's
  Runbooks; `....//` and a double-encoded `../`).
- **Attacker pages:** the collector serves CSRF decoys at `/csrf/<page>/<mode>` and a look-alike of
  the portal's sign-in at `/phish/portal/<mode>`. The gateway's 8091 sends `frame-ancestors 'none'`
  except on those two paths, where only the presenter may frame them.
- **Presenter:** the `attacker-web` lesson fence (Open in Victim loads a collector page in the Victim
  pane; Copy copies its URL). `frame-src` lists the collector's `/csrf/` and `/phish/` paths only, and
  the address bar follows an attacker page back to the target, but only under the lesson's own
  `/v/<variant>/<mode>/`.
- **Victim bot:** a forwarder for `127.0.0.1:<PORTAL_PORT>` and two actions, `erik-opens-attacker-page`
  and `erik-follows-portal-link`. A lesson may use only the actions for its own target, and only the
  collector's known pages (one shared list for the parser, the client, the bot and the collector).
- **Attacker pages follow the mode:** a victim-link or victim-bot fence that names a collector page
  (open-redirect's `next`) opens the look-alike of the mode the presenter is in.
- **The back office's admin API** (`vertical-admin-api`) takes only the portal's own Origin and a JSON
  request in every mode, so another site's form can't use an admin's session; the lesson's curl
  commands send both. A sign-in through `open-redirect` or `idor-uuid-leak` without a usable target
  lands on the role's own page (the admin in the back office).
- **Attacker box:** `ffuf` and two self-authored wordlists in `/opt/wordlists` (`common-paths.txt`,
  `months-2021.txt`).
- **The portal's registry holds the A01 variants** (the plain app stays at `/app`); the `portal` database
  role may also update a customer's role and password hash, an invoice's status, the account settings
  and the sharing rows (lab data only).
- **CSRF and SameSite:** ports don't make sites, so `127.0.0.1:8091` and `:8082` are the same site and
  `SameSite=Lax` gives no protection; the Fixed modes use a session-bound token and an exact `Origin`
  check.
- **Test helpers:** the order-based `traceCursor` for stack tests posts a "test cursor" note, so those
  notes show in the presenter's trace strip while the tests run. The A01 lessons' quoted code is
  checked against the sources like A03's.
- **Not released yet:** no version bump; the release waits for the owner (four A03 lessons are paused).

- **A03 command injection on the intranet (`cmdi-append`, `cmdi-blind`, `cmdi-eval`):** IT's Network
  check pastes the host into `ping` (the naive blocklist for `; & |` misses a line break and `$( )`;
  the fix runs `ping` from an argument list); Finance's Invoice archive pastes the label into `tar`
  and answers only ready or failed, so the lesson proves it by timing and by a call to the attacker's
  collector (the naive double quotes still expand `$( )`; the fix allowlists the label and runs `tar`
  without a shell); Finance's Quick calculator runs the expression with `eval` (the naive function
  blocklist is bypassed with a function name assembled from a string; the fix is an arithmetic parser).
  Server-side payloads use the collector's address `10.68.0.20:8000`, not `{{collector}}`.
- **Intranet plumbing:** per-variant routing (`/v/<variant>/<mode>/`), the staff layout, `frame.js` so
  the Victim pane's address bar follows the pages, and trace events (`trace.php`, `quiet.php` for the
  quiet inputs).
- **Lesson quotes for PHP:** `test/unit/lesson-quotes.test.ts` also checks `php` fences against the
  intranet's sources, and rejects a fence without a real code line.
- **`iputils-ping` in the intranet image:** the Network check needs a real `ping`, and the PHP image has
  none. The setuid bit and file capability are removed, so it pings through unprivileged ICMP datagram
  sockets and the container's `cap_drop: [ALL]` stays as it is.
- **The intranet is bounded:** its lessons run attacker-chosen commands, so it gets a 256 MB memory
  limit, 128 processes and 16 MB on each `tmpfs` mount (the containment tests check all three).
  A handler error is the intranet's plain error page; a NUL byte in the Network check's host is a
  "couldn't check" message instead of an empty 500; the calculator shows `0`, not `-0`; and the
  archive download opens a file once and checks that what it reads is the file it checked.
- **Paused for the owner:** the SSTI lesson (`ssti-twig`) and the reverse-shell lesson
  (`cmdi-reverse-shell`) are not built yet; see docs/backlog.md.
- **The attacker's collector:** `attacker/collector.py` listens on the attacker box (`10.68.0.20:8000`
  on `nordvik`) and is published by the gateway on `127.0.0.1:8091` (`COLLECTOR_PORT`, with
  `frame-ancestors 'none'`). Payloads send loot to it; its Loot page lists what arrived (the log is
  on a tmpfs, so a restart of the attacker clears it). Lessons write its address as `{{collector}}`, and `\{{` is a literal `{{`.
- **Presenter changes for the XSS lessons:** the fences `victim-link` (Open in Victim, with its crafted
  link checked and encoded) and `victim-bot` (Run the victim, with a status line), the trace kind
  `browser` for what the bot did, a `/api/status` probe that disables Run while the victim is stopped,
  and `POST /api/victim/run` behind the same exact-Origin check as the other state-changing APIs.
  A run whose sign-in fails now reports the failure (it used to say "Done"); a victim that answers but
  whose browser broke says so instead of "isn't reachable"; several Run buttons in a step have unique
  accessible names. The presenter refuses a `victim-bot` fence outside the Demo step or inside a list
  or quote, and a `victim-link` that climbs out of its mode (`../fixed/…`). "Reset everything" resets
  the targets first and the victim bot after them, best effort: a stopped or broken victim no longer
  fails the reset, it adds a `note`.
- **Test harness:** every browser case now really runs in its own mode (the case table used the
  mode's page before the switch had taken effect, so some Naive and Fixed cases ran against the
  wrong mode).
- **A03 XSS filter bypasses on the shop's gift card designer (`xss-filter-bypass`):** the designer
  previews a card and allows `<b>` and `<i>`, so the shop filters the message instead of encoding it.
  Vulnerable deletes `<script>` tags, so an `<img onerror>` walks past; the naive fix also refuses an
  `on…=` attribute after whitespace, and `<svg/onload=…>` (a `/` as the separator) walks past that. The
  fixed mode encodes everything, allows back exactly `<b>`, `</b>`, `<i>` and `</i>`, and sends a strict
  CSP; the lesson names DOMPurify and sanitize-html for richer allowlists. The shop's gift card page
  gains its form (recipient, message, amount).
- **A03 XSS keylogger through the shop's sign-in notice (`xss-keylogger`):** the sign-in page prints
  the link's `msg` above the form unencoded; the attacker's link loads a keylogger from the collector,
  the victim bot (Erik) signs in key by key, and the lesson's curl signs in with what it typed. The
  naive fix is a CSP with `'unsafe-inline'`: the external script is blocked (the trace shows the CSP
  report), and an inline keylogger in an `onerror` handler runs anyway. The fixed mode shows notices by
  code (`login?msg=expired`) and sends a strict CSP. The presenter can also play Erik with the link. A
  sign-in notice now takes the place of the page's tagline, so the page still fits the Victim pane.
- **A03 XSS session-cookie theft through the shop's support inbox (`xss-cookie-theft`):** anyone can
  write to Contact support, and the back office's Support inbox shows the message unencoded; the victim
  bot (the shop's admin) reads the inbox and its session cookie reaches the attacker's collector, and the
  lesson's curl replays it into the back office. The naive fix makes the cookie `HttpOnly`; the script
  then reads the Customers page as the admin and sends the email addresses instead. The fixed mode
  encodes the message and sends a strict CSP. The first lesson to use Run and the collector end to end.
  The victim bot now waits at most 5 s for the network to go quiet, so a payload that beacons on a timer
  no longer fails its run. The browser cases find a Run's status in its own figure and can check the
  trace strip. The shop's seed is loaded as UTF-8 ("Åland" was double-encoded).
- **A03 DOM-based XSS in the shop's store finder (`xss-dom`):** the page's script reads the city from
  `?city=` or `#city=` and writes it with `innerHTML`; the naive fix is a server filter that refuses
  `<` and `>`, which never sees the part after `#`; the fixed mode sets the city as text and sends a
  strict CSP. A victim-link may now contain a colon after `?` or `#`. The browser case table switches
  mode with the presenter's own switch (so a crafted link is built for the case's mode), `openLink`
  steps must say what they show, and the Victim address bar must show the link's URL first.
- **A03 stored XSS in the shop's product reviews (`xss-stored`):** a review is stored and shown to every
  visitor of the product; the naive fix escapes the review text but trusts the nickname because the form
  limits it to 24 characters, which only the browser enforces (curl posts past it); the fixed mode
  encodes every field, checks the length on the server and sends a strict CSP. The product page's form
  now posts to `product/<id>/reviews`.
- **A03 reflected XSS on the shop's search (`xss-reflected`):** the search term lands unencoded in the
  heading and an inline script; the naive fix encodes only `<` and `>` and loses to a quote; the fixed
  mode encodes per context, hands the term over as a JSON data block and sends a strict CSP. A
  victim-link may now contain spaces (they are percent-encoded when the link opens).
- **A victim browser on the lab network:** the `victim` service (headless Chromium, `10.68.0.14`,
  no published port) signs in as the shop's seeded admin or Erik and does what a lesson's Run
  button asks, taking orders from the presenter only, one run at a time. It is locked down like a
  target (Chromium's own sandbox is off; SECURITY.md says why), is restarted by "Reset everything",
  and its trace events are accepted only from its own address.
- **The second-order lesson is repeatable and honest:** every Demo step (Vulnerable, the attacker
  box, Naive, Fixed) uses its own hostile name and new password, so no step passes because of the
  one before it, and the lesson says to press Reset before repeating it. The terminal step registers
  `admin' -- -2` and the lesson says what each command prints (`303`). The shop's sign-up form puts
  two fields per row, so a refusal still fits the Victim pane.
- **Password changes end old sessions:** a portal password reset signs out every session of that
  customer (and says so), and the shop's Change password ends the user's other sessions and gives
  the current browser a new one.
- **Portal reset codes are capped:** at most three unused codes per customer in 15 minutes; past
  that the portal gives the same reply and creates no code.
- **The portal has no superuser connection any more:** the unused Postgres superuser pool and its
  `REPORTS_DB_*` settings are gone, as are the placeholder `sqli-time-blind` and `sqli-stacked-rce`
  entries (they come back with their lessons). The plain portal is mounted at `/app`, and the
  portal home links to `/app/login`.
- **Track your order** no longer fails with a 500 when an injected UNION puts NULL or text in the
  status or total.
- **`mongo` is healthy only once seeded:** its healthcheck signs in as the shop's user and counts
  the club's members.
- **Tests:** the lesson-quote check reads Why against `vulnerable.ts` and Fix against `fixed.ts`;
  `inAttacker` kills its `docker compose exec` on timeout; the sqlmap trace marker is unique per run.
- **Documentation for the A03 SQL and NoSQL lessons:** README (the lesson list, the `mongo` service,
  new screenshots), CLAUDE.md, SECURITY.md (MongoDB) and the backlog. The paused lessons `sqli-time-blind` and `sqli-stacked-rce` are listed there as
  waiting for the owner's decision.
- **Tests:** the "operators in both fields" check now pins the sign-in to Anna Berg, the first name in
  the member index (the lesson says so), and the browser table checks Anna's member page, the
  longest one, fits the Victim pane.
- **The Nordvik customer portal is a real app** (still without a lesson): sign-in, invoices, a back
  office, password reset with a code, per-mode sessions, trace events and the real address in the
  Victim pane's bar.
- **Lessons have an order:** an optional `order:` number in a lesson's front matter sorts the
  variants of a category in teaching order (A03 uses 10 to 90).
- **A03 NoSQL operator injection** (`nosqli-login-bypass`): the Nordvik Club sign-in on the shop
  (`club/login`) passes the request body's fields straight into `members.findOne`, so a JSON body
  with `{"$ne": null}` as the code signs in as any member, from the attacker terminal (the browser
  form can only send text). The naive fix blocks `$ne` and falls to `$gt`; the fixed version checks
  that both fields are strings and compares with `$eq`.
- The trace stream now sends `X-Accel-Buffering: no`, so the gateway no longer holds back live events
  once a variant's history is longer than one buffer.
- **The Nordvik Club in MongoDB** (`mongo`, MongoDB 8.0): the shop's loyalty members, seeded from
  `targets/shop/db/club-init.js`, for the coming NoSQL injection lesson. It is contained like the
  other databases (only on `nordvik`, read-only, uid 999, no capabilities, data on `tmpfs`) and
  Reset restarts it with the shop, before the shop. The trace strip has a new `nosql` kind.
- **A03 automated SQL injection with sqlmap** (`sqli-sqlmap`): the shop's Products page pastes the
  category id from the URL into its query; sqlmap, run from the attacker box, finds the parameter,
  reads the banner, lists the tables and dumps the users. The naive fix blocks sqlmap's
  `User-Agent` and falls to `--random-agent`; the fixed version validates the number and binds it.
- **A03 second-order SQL injection** (`sqli-second-order`): the shop's sign-up stores the username
  with a bound INSERT, but Change password later pastes that stored name into an UPDATE, so
  registering as `admin' -- -` changes the admin's password. The naive fix blocks comment
  characters at sign-up and falls to `admin' OR 'a'='b`; the fixed version binds every value and
  updates by id. The shop's account page now shows "Your password has been changed."
- **A03 boolean-based blind SQL injection** (`sqli-boolean-blind`): the shop's sign-up page says only
  "taken" or "available" for a username, and that one bit, asked repeatedly, reads the admin's
  password hash. The naive fix escapes quotes by hand and falls to a backslash and a numeric
  comparison; the fixed version binds the name.
- **A03 UNION-based SQL injection** (`sqli-union-enumeration`): the shop's product search pastes the
  search text into its query and lists every row, so a `UNION SELECT` walks from the column count
  to the version, databases, tables, columns and the users' password hashes. The naive fix strips
  `union select` and falls to `UNION/**/SELECT`; the fixed version binds the text.
- **A03 error-based SQL injection** (`sqli-error-based`): the shop's "Track your order" page prints
  database errors, so MySQL's `ExtractValue` carries the admin's password hash out in an error
  message (in two halves, because MySQL shows 32 characters). The naive fix blocks `extractvalue`
  and falls to `updatexml`; the fixed version validates, binds and hides errors.
- The shop's header shows a lesson's links (such as Track order) signed in as well as signed out,
  also in My account and the back office.

- **The Victim pane is a bright browser window** in both themes, with the frame's real address on
  top, so it never looks like the black attacker terminal. Nordvik's apps are light only.
- **Exploits land where a real app would take you.** The SQL injection login now redirects into the
  shop's back office ("Welcome back, admin", revenue, every order and every customer's email)
  instead of showing a status line. Customers land on My account; Sign out works.
- **A simple, real-feeling Nordvik shop** that fits the Victim pane with no scrollbars: navigation,
  a sign-in form with one field per row, a back office with Dashboard, Orders and Customers tabs, real sessions (a
  cookie per mode), and seeded orders and customers. Its size follows the pane, so it fills the
  window on a 1080p screen and still fits at 1280 × 800.
- **Made for a 1080p screen:** the page uses more of a 1920 px wide screen, the Victim pane's head
  keeps the address on one line, and the trace strip shows about three rows (it scrolls), so the
  panes keep their height.
- **The attacker terminal no longer flickers or jumps** when a second tab, a test or a screenshot
  attaches to it: the smallest open terminal sets the size, the size overlay is off, and any spare
  space is blank instead of a grid of dots. Ending the shell starts a new one at once, with no
  "Press ⏎ to Reconnect". Escape and Alt keys are no longer delayed.
- **Show one pane or both:** Both (the default) / Victim only / Attacker only next to Reset. The
  pane left takes the whole height, and the choice is remembered in this browser. Send shows the
  Attacker pane again.
- **Login fields named `customer` and `secret`:** password managers that ignore every opt-out
  (iCloud Passwords) no longer pop up over the form. The lesson's `curl` uses the new names.
- **No autofill dropdowns** on Nordvik's inputs: the browser and password managers (1Password,
  Bitwarden, LastPass, Dashlane) no longer suggest or offer to save values while you type a payload.
- **Lesson checks:** a terminal command in a lesson must be one line (Send refuses line breaks); the
  presenter refuses to start otherwise.
- **The attacker side is two real steps:** `curl` keeps the session cookie from the injected login
  (`303 -> …/admin`), then opens the back office with it.
- The "Intentionally vulnerable" bar above the header is gone; the warning stays in the README
  and on the About page.

## 0.2.0 (2026-11-27)

The foundation: the contained stack, the presenter app and the first live variant.

- First lesson: **A03 SQL injection, "Logging in without a password"**. The five steps are
  written for developers. Why quotes the vulnerable line, and Fix explains bound parameters and why
  the naive blocklist falls to `admin' #`. Recap links CWE-89 and the OWASP cheat sheet. The Demo
  has the payloads for the Victim pane and a `curl` for the attacker terminal.
- Nordvik shop (Express and MySQL, seeded customers and products) with the login bypass in three
  modes: Vulnerable (string-built SQL), Naive fix (a `--` blocklist, bypassed with `#`) and Fixed
  (bound parameters). Every query it runs shows in the trace strip.
- Attacker box: a Kali container (ttyd, tmux, sqlmap, netcat, curl) shown as a web terminal in the
  presenter's Attacker pane. Send to terminal types a lesson command into it without pressing Enter.
  The terminal and its keys service listen only on the attacker's address on the `front` network, so
  the targets cannot reach them; the container refuses to start without that address. ttyd also
  checks the WebSocket origin. Runtime containment tests cover the targets' view of the attacker.
  Its base image is pinned by digest.
- Reset works: the presenter's Reset restarts a variant's system (database first, so it reseeds)
  and waits until it is healthy again. A second Reset while one runs is refused. The resetter only
  ever restarts containers labelled `nordvik.resettable=true` in this Compose project, and runs as a
  non-root user (`DOCKER_SOCKET_GID` sets the socket's group).
- Nordvik customer portal (Express and PostgreSQL, seeded customers and invoices) and intranet
  (PHP on Apache, staff directory) skeletons, both contained with no added capabilities. No
  vulnerabilities in them yet.
- Contained Compose stack: only the gateway publishes ports, all on `127.0.0.1`; the `front`,
  `nordvik` and `control` networks are internal; every target and database is read-only with
  `tmpfs` scratch, no new privileges and no capabilities. The gateway checks the Host header on the
  presenter and terminal ports, and the WebSocket Origin on the terminal.
- The presenter has its Birch Paper look: warm paper, a light Source Serif 4 headline (self-hosted),
  fjord-blue and lingonberry accents, line icons for all ten categories, a Nordvik logo and a fjord
  illustration. Light or dark follows the system.
- Presenter client: ← → move between steps, 1/2/3 switch the victim between Vulnerable, Naive fix
  and Fixed, Copy and Send-to-terminal on every command, a live trace strip, Reset with an in-page
  confirmation, and projector mode (P) for larger type.
- Presenter server: home page with the ten categories, category and variant pages, About page with
  the version, a strict Content-Security-Policy, and a separate internal trace intake that accepts
  only valid events for known variants.
- The Fix step's diff no longer shows a blank line between every line of code.
- Tests in four tiers: unit tests, the static containment test (both on every push), stack tests
  and browser tests (Chromium, plus Firefox for Reset and Send) against the running stack (nightly
  or on demand in CI).
- Dependabot also keeps the Docker base images and the Compose images up to date.
- No container can connect to a service on the host: the internal networks give the host no address
  on their bridges (`inhibit_ipv4`). `internal: true` alone still let a target reach a listener on
  the Docker host through the bridge's gateway address. The runtime test now proves this with real
  listeners instead of a name that doesn't resolve.
- The gateway refuses cross-site requests (`Sec-Fetch-Site`) on the presenter and terminal ports, and
  only the presenter may frame the attacker terminal (`frame-ancestors`, following `PRESENTER_PORT`).
  Stack tests now prove the Host, WebSocket Origin, Sec-Fetch-Site and framing guards at runtime.
- The resetter checks that it can use the Docker socket at startup and in its healthcheck, so a wrong
  `DOCKER_SOCKET_GID` fails at `docker compose up` instead of at the first Reset. The README explains
  the setting on Linux, and the nightly stack workflow sets it.
- Ending the attacker shell (`exit`, Ctrl-D) no longer kills the terminal: a reconnect starts a new
  shell, and Send does too.
- Reset is safer and clearer: the confirmation opens on Cancel, so a stray R and Enter can't reset
  the lab; a successful reset clears the trace strip (also after a reload); a reset that outlasts the
  presenter's wait says it may still finish, and the wait now covers the resetter's worst case; a
  page whose target was down reloads after the reset.
- After Send, focus moves to **Go to the terminal**: Enter there puts the keyboard in the terminal,
  and the next Enter runs the command (Enter on Send would only send it again). Send's errors say
  what went wrong (text not allowed, refused, terminal unreachable), keep focus on Send, and the
  presenter and the attacker share one 4096-character limit.
- The Attacker pane says when the attacker box isn't running, with the command to start it, and shows
  "Connecting to the attacker terminal…" until the terminal loads.
- On the Demo step the panes, the trace strip and Reset fit the window (also in projector mode), so
  the trace and Reset stay in view.
- Long lines in the Fix step's diff and in code blocks wrap instead of being cut off on small screens,
  and text links have 44 px touch targets.
- The trace strip reconnects after the browser's back/forward cache and ignores events with an
  impossible time. Lesson files saved with a byte order mark load. Health probes never follow
  redirects. The Nordvik targets' buttons are readable in dark mode (contrast above 4.5:1).
  `.gitattributes` keeps LF line endings for the files the containers use.
- The gateway proxies to fixed addresses only (the shop, portal and intranet now have fixed IPs on
  `nordvik`), so it never resolves a name: while a target restarts, its name can't go to outside DNS.
- The target ports (8081 to 8083) now require `Host: 127.0.0.1:<port>` and refuse cross-site
  requests too, so a DNS-rebinding page or another website can't drive the vulnerable targets.
- A link to the presenter from another site opens it (a top-level navigation is allowed on port 8080
  only); framing and every other cross-site request are still refused, and the terminal port refuses
  even links.
- Every base image is pinned by digest (multi-arch, amd64 and arm64), as the Kali image already was.
- The Victim frame is sandboxed (`allow-scripts allow-forms allow-same-origin allow-popups`): a
  target page can no longer navigate the presenter's window.
- The presenter sends `Referrer-Policy: same-origin` instead of `no-referrer`, which Fetch-spec
  browsers answer with `Origin: null` on POSTs. Reset and Send are also tested in Firefox.
- A trace event or Send text of the full 4096 characters is no longer dropped when it is full of
  quotes, control characters or non-ASCII text: both request bodies may be up to 32 KB.
- A reset of every system can't be cut off by Node's own 300 s response timeout: the presenter's
  wait stays under it, and such a timeout is reported as "may still finish". The resetter restarts
  every database before the apps that use it also for a full reset.
- Lessons must offer the Vulnerable and Fixed modes, and command fences may be indented by up to three
  spaces, as in Markdown.
- A second Reset press while one runs says "Already resetting" and sends nothing, so it can never
  start an unconfirmed reset.
- Keyboard and screen readers: the attacker terminal no longer takes the page's keys when a step
  loads; it is out of the tab order, with **Go to the terminal** as the way in and a hint for the way
  out (click outside it, or F6, ⌘L on a Mac, then Tab). The single-key shortcuts (R, P, H, C, 1, 2,
  3) can be turned off next to the shortcut legend or on the About page. Each step has its own page
  title. Copy and Send say which command they act on; the trace strip is a focusable, polite log;
  Victim, Attacker and the trace are their own regions; Reset, Projector and the mode switch expose
  their keys; the Reset confirmation closes with Escape from anywhere; the warning banner is a named
  region; the owasp.org links name their category; the diff is a named group; announcements use a
  status region that exists from page load; and the Projector and shortcut switches show their
  pressed state with a fill and a check mark, with 3:1 borders on the quiet controls.
- Upgrading from an earlier build of 0.2.0: the network options and addresses changed, so run
  `docker compose down` once before `docker compose up`.

## 0.1.0 (2026-11-27)

- Project created.
- Design agreed: a presenter app with real attacks on a containerised fictional company,
  all ten categories at full depth (see docs/superpowers/specs/).
