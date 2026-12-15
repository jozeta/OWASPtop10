# Backlog

Known open items left after the 0.2.0 foundation. None of them blocks presenting the current
lesson. Remove an item when it is done; add new ones under the matching heading.

## A03 lessons paused for the owner's decision

- **`sqli-time-blind`** (the portal): paused, waiting for the owner's decision. No lesson and no
  registry entry yet (it comes back to `targets/portal/src/variants/index.ts` with its lesson; the
  skipped trace test in `test/stack/portal-app.test.ts` waits for it).
- **`sqli-stacked-rce`** (the portal): paused, waiting for the owner's decision. No lesson and no
  registry entry; it would need a Postgres superuser connection, which the portal no longer has
  (re-check containment with `test/stack/containment-runtime.test.ts` if it ships).
- **`ssti-twig`** (the intranet): paused, waiting for the owner's decision. A safety check refused its
  content while the command injection plan was being built, so nothing of it exists yet (no lesson, no
  variant files, no Twig dependency).
- **`cmdi-reverse-shell`** (the intranet): paused for the same reason, waiting for the owner. Nothing of
  it exists yet. If it ships, it needs a containment check of the `nordvik` network (the shell must
  only reach the attacker box).

## A06 lesson paused for the owner's decision

- **`log4shell`** (`warehouse`, "Lager 3"): paused again (2026-12-03). The owner unpaused it; its plan and
  spikes are on the unmerged branch `worktree-log4shell` (`docs/superpowers/plans/2026-12-03-a06-log4shell.md`,
  `targets/warehouse/SHA256SUMS`). The spikes proved the full chain on Azul Zulu 8u181, but its aarch64 build is
  Zulu Embedded (evaluation licence), which the owner declined. Free JDKs: current Temurin 8 refuses the
  BeanFactory gadget by default, and Debian's OpenJDK 8u181 already has the `trustURLCodebase` check. A safety
  check then stopped the next attempt (Temurin 8u352 with the BeanFactory gadget), so nothing else was built.
  Open for the owner: Zulu Embedded under its evaluation terms, or a lab-set JNDI flag on a free JDK.

## Owner decisions (A06)

Nothing built depends on these, and nothing in A06 widens containment.

- **O1. `log4shell`** stays paused (above). The `a06` profile and `needs:` are generic, so it can join them.
- **O2. Moving A05's `storage` and A10's services behind profiles** was out of A06's scope. With profiles in place it
  is a config change plus `needs:` lines.
- **Dependabot ignore rules for the old components (R16).** None is added, because no old component is in a
  manifest Dependabot reads (`.claude-standards` records the waiver). Once the repo has a GitHub remote, its
  dependency graph will alert on `targets/portal/src/variants/lodash-pollution/locks/{vulnerable,naive}`; dismiss
  them as vulnerable on purpose, or ask for a rule.
- **ImageMagick's Fixed is 7.1.2-25**, not the newest 7.1.2-36: no mirror served 7.1.2-36 with the same bytes when it
  was pinned. Bumping it is a `targets/converter/SHA256SUMS` entry, the converter Dockerfile's version and
  `fixed.ts`'s path.
- **Carried over, unchanged:** the four paused A03 lessons, A02's O1 and A07's question about ports 8081 to 8083.
  A06's server-side fences use `nordvik` addresses and do not depend on the answer.

## A06 leftovers (accepted, not fixed)

- **`shellshock-cgi` posts no trace for the CGI.** A trace call inside the status script would add code to the
  mode files that a payload could fake as well, and the Fix diff would no longer be the shebang and its marker
  line alone. The console page posts `nas: console opened`; the payloads' evidence is the attacker's terminal, and
  the lesson says so.
- **A command a Shellshock payload starts can outlive the CGI.** `CGIScriptTimeout 10` ends the request and mod_cgi
  kills the script's shell, but a command that shell started (a `sleep 30`, say) runs on as an orphan until it ends
  by itself. It runs as `www-data` inside the intranet's bounds (128 processes, 256 MB, read-only, no capabilities)
  and a Reset of the intranet ends it: the same exposure as the A03 command injection lessons.
- **The NAS's HR backups can be deleted by a payload.** `payroll-2021-11.zip` and its two siblings are sparse files
  the intranet's entrypoint makes on `/tmp` at every start (real sizes, no image bytes, no tmpfs space), owned by
  `www-data`. A Vulnerable or Naive payload can delete or change them until the intranet restarts (Reset does it).
- **The guided stage cannot upload a file (R14).** The avatar upload is a raw `PUT`/`POST` of `image/png`; the
  stage has no way to attach a file to the Victim pane's uploader, so every `imagemagick-file-read` step is a
  terminal step (`curl --data-binary`), and the Victim pane is Anna's Account page showing the same picture.
- **The advisory snapshot is dated and small.** `/opt/advisories/snapshot.json` is the snapshot of 2026-12-01 and
  covers jQuery, lodash, Bash and ImageMagick only, with CVE ids (no GHSA ids, which could not be checked offline).
  `vulncheck.py` says "no known advisories" for anything else, so it is the lesson's tool, not a scanner. A new A06
  component adds its entry, with a new date.
- **The converter is not restarted by "Reset everything".** It holds no state (each job has its own folder, removed
  afterwards). To restart it: `docker compose --profile a06 restart converter`. A08 (R11) made the extras
  per-service skips (`resetsWith`, `bestEffort` in `reset.ts`), so giving the converter `resetsWith: ["portal"]` would
  now restart it when it runs and skip it otherwise; that is the owner's call.
- **Every conversion logs libpng's `Raw profile type` keyword warning** to the converter's log, in every mode. It is
  harmless and not shown to the room.

## A04 lessons paused for the owner's decision (R17)

None: all seven A04 lessons were built (`client-trusted-price`, `negative-quantity`, `coupon-stacking`,
`checkout-step-skip`, `points-after-refund`, `gift-card-race`, `reset-host-poisoning`). No safety check refused A04
content, and every spike passed (the race 50/50 at 600 ms).

## Owner decisions (A04)

Nothing here widens containment, and nothing built depends on these.

- **O1. The poisoned header carries the collector's `/oob/<mode>` prefix** (R10), because the Callbacks page lists
  only that path. A collector that logged every path would let the header be a bare host, as a real attacker's would.
- **O2. Fjordpost Mail links every URL** (R12). The alternative is linking only the portal's port and the
  collector's, which keeps the Victim pane from showing a refused frame on a manual click (below).
- **O3. The design's "jacket" is the wool blanket** (R2): adding a product would change A03's listings.
- **Carried over, unchanged:** the four paused A03 lessons, `log4shell`, A02's O1, A07's question about ports 8081 to
  8083 and A08's O1 to O3. A04's server-side fences use `nordvik` addresses and do not depend on the answers.

## A04 leftovers (accepted, not fixed)

- **A manual click on a collector link in the Victim pane shows the browser's refusal.** Fjordpost Mail links every
  URL (O2), and the collector's `/oob/` answers `frame-ancestors 'none'`, so clicking Erik's poisoned link by hand in
  the presenter shows a refused frame. The lesson never does: the victim bot clicks it, and the stage never clicks a
  link.
- **Each lesson's basket is a constant (R3)**: the blanket; the blanket and the coffee pot; the mittens. Placing an
  order never empties it, so a Demo part runs again without a cart feature that teaches nothing. A later lesson that
  needs a real cart adds one.
- **Fjordpay's fraud screening is a 600 ms constant** (`SCREEN_MS`, `targets/shop/src/a04/screening.ts`, outside the
  Fix diff). It makes the race deterministic (50/50 under load in Task 8); the What says the provider takes about half
  a second. If a slower machine ever misses, raise it to 1 000 ms rather than loosen the tests.
- **Naive gift card seeded at 949 SEK** (not 500), so the plain parallel attempt spends 449 and the two-session bypass
  starts from 500 and lands at 51; the lesson names 949 for Naive.
- **Unlocked caps.** The coupon cap (10 per basket) and the per-scope row cap (`MAX_ROWS_PER_SCOPE`, 200) count without
  locks, so parallel Vulnerable or Naive requests can overshoot by a few, and restoring a failed order's claimed
  coupons can push a basket past 10 (the scope cap bounds it). Fixed's unique key decides on its own.
- **A refund's Club revocation is outside the MySQL transaction.** `points-after-refund` commits MySQL last, after the
  Mongo revocation; a MySQL commit failure after the revocation leaves the points taken back and the order placed
  (rare, no compensation; the lesson's Fix names it and an outbox as the real answer). The same holds for a buy's grant.
- **The reset lesson's fences hard-code `127.0.0.1:8082`** (only `{{collector}}` is a placeholder), so a non-default
  `PORTAL_PORT` breaks Naive's `@` fence.
- **The price lesson's attack is two terminal steps**, not a Victim-pane edit: a hidden field can't be typed by
  `nordvik:fill`, which fills only named text fields.
- **Zombie processes under ttyd in the attacker.** After a browser run in A04's Task 8 the attacker box showed 57
  zombie `tmux:` processes (from the browser tests' terminal connections; ttyd is PID 1 there and doesn't reap); after
  Task 11's whole suite it had 2. Harmless until the pids limit; an attacker restart clears them. An init (`tini`, or Compose's `init: true`) would reap them.

## A04 open items (parked after the final fix wave)

- **Lesson wording:** checkout-step-skip could say Fjordpay's record is a lab stand-in written for any Luhn-valid card;
  gift-card-race's Fix could name the two-transaction crash window (the debit committed, the order in a second
  transaction); client-trusted-price's "nothing reads them" could add that the plumbing checks the posted price and
  total are whole numbers.
- **Code:** client-trusted-price `fixed.ts` as an expression-bodied arrow (a shorter Fix diff).
- **Tests:** the race test's `$( (` spacing, an optional trace-order assertion for Fixed's overlap, and Fixed's upper
  bound and mixed signs for negative-quantity in the fixed matrix.

## A08 lessons paused for the owner's decision (R18)

None: all six A08 lessons were built (`unsigned-cookie`, `unsigned-webhook`, `script-without-sri`,
`insecure-deserialization`, `dependency-confusion`, `unsigned-update`). No safety check refused A08 content.

## Owner decisions (A08)

Nothing here widens containment, and nothing built depends on these.

- **O1. The agent's trust anchors.** The desktop agent fetches the lab CA and Nordvik's public release key from the
  portal's `nordvik` address once at start and pins them (like A02's O3 for the victim's CA). The alternative is to
  build them into the agent image from one shared build stage with the portal. Today a portal rebuild that makes a
  new CA or key needs `docker compose --profile a08 restart agent`.
- **O2. The CDN is a path on the shop** (`cdn/`, read from `vendors` with `Host: cdn.fjordpay.example`), because a
  separate browser origin would need a new published port. A real `cdn.fjordpay.example` origin is a gateway change.
- **O3. npm in the attacker box** (R12: Node and npm copied from the pinned Node image) so the lesson shows the real
  `npm publish`, or a small standard-library `npm-publish.py` that sends the same document.
- **Carried over, unchanged:** the four paused A03 lessons, `log4shell`, A02's O1 and A07's question about ports
  8081 to 8083. A08's server-side fences use `nordvik` addresses and do not depend on the answer.

## A08 leftovers (accepted, not fixed)

- **The agent's key and CA are fetched at start** (O1 above): accepted like A02's O3; the agent retries for a minute
  while the portal starts and refuses anything but a PEM certificate and an Ed25519 key.
- **The public npm stand-in is shared by the three modes (R15)**, because it is one public registry. It cannot change
  an outcome (Naive pins the direct name, Fixed is scoped and locked), but it orders the lesson: present Vulnerable
  before Naive, and a version published once can't be published again until Reset of the intranet restarts
  `vendors`. Recorded in `.claude-standards`.
- **The CDN sits behind the shop's own path** (O2), so no new port is published; the Victim pane's address bar shows
  the shop, and the trace names the file and its hash.
- **`account/devices?check=now` is a GET.** It only asks Erik's laptop to check for updates (it sets a flag the next
  heartbeat reads), so the lesson can open it as a `victim-link`; it changes nothing an attacker could use, and a
  CSRF on it only makes the laptop check sooner.
- **Swap files outlive a presenter Reset.** Reset restarts the portal and the agent, not the attacker's Wi-Fi, so a
  swap file (at most 10 minutes old) could answer the next Vulnerable or Naive check. Each lesson part puts its own
  swap in place before it checks; `resetA08Portal` clears them for the tests.
- **If `log4shell` resumes, it takes `10.71.0.0/24`.** Its plan on `worktree-log4shell` named `10.70.0.0/24` for
  `warehouse`, which A08's `build` network now uses.

## A08 open items (scheduled for the plan's final fix wave)

- **Semgrep flags the `unsigned-cookie` Naive decode fence** (`generic.secrets.security.detected-jwt-token`,
  `content/A08/cookie-integrity/unsigned-role-cookie.md`): its literal `eyJ….<hash>` cookie looks like a JWT, and
  CI's whole-repo Semgrep fails on it. The fence should read the cookie from a jar or a file instead (as the A02 JWT
  lessons do), and its test follow.
- **Processes a payload starts outside its process group.** A `setsid`/detached process started by a build's install
  script or an update's `install.sh` can outlive the group kill (bounded by the pids limit and the read-only root); a
  sweep of the service user's processes after each build or install, one install at a time across the agent's modes,
  and a stack test for it are planned (SECURITY.md).
- **`resetA08Intranet` does not restart the builder**, and the builder API's `readBody` leaves an oversized body
  unread.
- **`unsigned-update` wording:** a missing `latest.json.sig` shows "update failed" where the lesson says "signature
  invalid", and the lesson's "a real updater would also refuse older versions" should say that this agent already
  does.
- **`dependency-confusion`'s publish fences `cd` the shared terminal** (`cd /opt/payloads/a08/… && npm publish`), so
  the next lesson's prompt shows that folder. Harmless, but a subshell (`(cd … && npm publish)`) or `npm publish
  <folder>` would leave the prompt as it was.
- **`unsigned-update`'s stage headline for the check step** is the paragraph before its fence, the swap's expected
  output ("Swapping vulnerable/downloads/… for 10 minutes."), not a sentence about Erik's check; a `guide-6:` caption
  would fix it. The step shows "Done" while the row still says "checking for updates…": the result arrives a few
  seconds later on the same live page.
- **Earlier task minors:** Fixed `unsigned-cookie`'s comment that mentions test plumbing in the Fix diff, and its
  `guide-13-why` wording; the webhook's Naive prototype-swap test, a full replay store answering 503 rather than 409,
  and the missing `badge-awaiting` CSS; the vendors `/healthz` placement against `/__count`, the CDN fetch's overall
  timeout and a PUT source allowlist.

## A09 lessons paused for the owner's decision (R15)

None: all five A09 lessons were built (`attack-leaves-no-trace`, `secrets-in-logs`, `log-injection`,
`brute-force-no-alert`, `logs-deleted-after-rce`). No safety check refused A09 content, and every spike passed.

## Owner decisions (A09)

Nothing here widens containment, and nothing built depends on these.

- **O1. The viewer lives in each lesson's own target** (R2), at `ops/logs` under the mode, with one look everywhere.
  The design called the intranet the natural home; one central intranet viewer would need a new fence kind (like
  `victim-mail`) or a published Nordvik Ops port, and the trace intake would have to accept the shop's and portal's
  events for intranet-target lessons.
- **O2. Fixed detects, it doesn't block** (R5): the UNION, the hydra guesses and the command injection still work on
  Fixed; the Fix diff is only the logging. The alternative (Fixed also blocks) makes the diff mix two lessons.
- **O3. Naive's log-injection bypass is a carriage return** (R9), which the viewer's HTML (and a terminal) shows as a
  new line. U+2028 is the fallback; spike 1.1 showed it isn't needed.
- **O4. Erik leaves his reset link unused** (R8), so the leaked token is still live; a new bot action,
  `erik-opens-reset-link`, does it.
- **O5. The alert thresholds** (R10): 20 failures per address in 10 minutes (Naive), 5 per account in 15 minutes and
  10 overall in 5 minutes (Fixed). Hydra makes about 25 failures before its hit, the spray 13.
- **O6. The log store is on its own network** (R12, `oplog`), unreachable from the attacker box, rather than on
  `nordvik`.
- **Carried over, unchanged:** the four paused A03 lessons, `log4shell`, A04's O1 to O3 and A08's O1 to O3.

## A09 leftovers (accepted, not fixed)

- **The log store can't tell modes apart** (Task 7 review M3): its one client is the intranet, so code execution in
  any intranet lesson can append to `logs-deleted-after-rce`'s Fixed scope, or raise a false "The local log lost
  lines" alert there, until the intranet's Reset restarts the store. It never deletes or changes a line
  (`.claude-standards`, SECURITY.md).
- **A flood can push lines out.** The store keeps the last 500 lines per scope and the viewer shows the last 30; the
  local file's 256 KiB trim can shrink `seq` under deliberate flooding and raise a true "lost lines" alert. The lesson
  says what a real system adds (retention, burst and silence alerts, a protected log host).
- **Per-account counting is bounded** by sso.php's 500 tracked non-staff keys (A07); the overall rule counts every
  failure.
- **A Network check aborted mid-request still logs and ships its line** (the PHP request runs on); the stage waits for
  each page, so only a test that clicks away notices.

## A09 leftovers (accepted, not fixed)

- **`logs-deleted-after-rce` lost-lines alert is evadable** (final review): with code execution the attacker can refill
  the local file (`seq 1 600 > /tmp/ops/log/...`), so the viewer's and the store's "lost lines" alert don't fire. The
  shipped `rm -f` line stays in the store. One clause in "What it still misses" would say so.
- **`log-injection` sign-in log write isn't wrapped** (`sign-in-log.php`): a failed `nordvik_ops_append_raw` turns the
  sign-in into a 500 (only under a broken `/tmp`); lessons 4 and 5 report and continue.
- **Shared escaping and locking** (Task 2 review): a typed backslash isn't escaped by the plumbing (it can't start a
  new line; Fixed's JSON escapes it), and `ops-log.php` ignores `flock()`'s result and doesn't check `fwrite` after
  `ftruncate` (a full tmpfs truncates a scope's log).
- **Fixed `secrets-in-logs` logs the raw path** (Task 4 review), not a route template, and a path over 200 characters
  is cut with no length marker. No route in the lesson carries a secret in a path segment.
- **`brute-force-no-alert`'s shared line** puts the capped staff ID before `from <ip>` (see CLAUDE.md); reordering it
  to `from <ip> for <staff>` would need the tests and prose changed.
- **`a09-fixed-matrix.test.ts`** (Task 8 review): lessons 3 and 5 take payloads from tables rather than `demoFence`;
  no Naive no-trace control for lesson 1; no assertion on lesson 5's shipped count.
- **Task 9's suite: the `fetcher` image vanished from the Docker engine mid-run** (cause unknown; recreating it with
  `docker compose up -d --build --force-recreate fetcher` fixed it).

## Owner decisions (OWASP Top 10:2025 lab)

Built as ruled in docs/superpowers/specs/2026-12-13-top10-2025-lab-design.md and
docs/superpowers/plans/2026-12-13-top10-2025-lab.md; each is easy to change.

- **Cross-listing, not copies.** A 2025 category lists lessons by id; a lesson keeps one home (its 2021 category, its
  folder, `/v/<id>`) and is in at most one 2025 category. The mapping is the plan's (from the 2025 introduction's
  mapping figure): SSRF under A01:2025, `dependency-confusion` under A03:2025, `verbose-errors` under A10:2025.
- **No lab switcher and no "current lab" state.** A lesson page is the same page in both labs; the cross-reference
  line and the origin notes are enough, and the agenda, the G handoff and the presenter channel stay as they are.
- **No resource-exhaustion (DoS) lesson** for A10:2025's first scenario, left out on purpose: it would degrade the
  shared stack in the middle of a talk. A future one needs its own bounded service first.
- **The lab's title is "OWASP Top 10:2025 lab"** (P-F14); the spec's "OWASP Top 10 lab, 2025 edition" was descriptive.
- **The 2025 ids are `A01-2025` … `A10-2025`** in URLs and `data-*`, shown as `A01:2025` (P-F11).
- **Both Fixed modes log the refusal to the target's server log only** (`console.error`, `docker compose logs`), not to
  an ops scope: A09's viewer belongs to the A09 lessons.
- **`fail-open-authorization` has `reset-before: true`** (FR-1, replacing P-F7's "no reset-before"): its reports only
  read, but A01's `mass-assignment` (Anna's role) and `vertical-admin-api` (her invoices) leave shared portal state
  changed, so the agenda resets the portal first; its tests start with `resetA01Portal`.
- **Regional reports' total sits in the heading row** (T5-C1), not in a table footer, so the page fits the Victim pane.

## Top 10:2025 lab open items (scheduled for the plan's final fix wave)

- **ContentError path** (Task 1 review): the three lessons-list errors name `presenter/src/catalog/labs.ts`, while the
  2025 lists are in `owasp-top10-2025.ts`; `home.spec.ts`' live-card floor (`>= 14`) is loose now that all 20 are live.
- **Agenda grouping** (Task 3 review): the presenter window's `p.pw-place` DOM order differs from its CSS `order`; the
  375–1280 fit and 44 px tests don't cover the 2025 or API groupings; regrouping announces nothing to a screen reader.
- **`fail-open-authorization`** (Task 5 review): no test reaches the page's 500 branch; the trace's 120-character cut
  can split a surrogate pair. Fixed's 403 for an admin's malformed `region` says the reports are for the back office
  (/code-review), and a customer whose city isn't one of the five seeded ones is in no region.
- **`transfer-without-rollback`** (Task 6 review): no test asserts Naive's undo trace line.

(The API Security lab settled two items that were here: a lesson page now has one line per other lab, and each
grouping ends with "Not in this lab", where the 2021 grouping shows A10:2025's two lessons and the API lab's two.)

## Owner decisions (OWASP API Security Top 10 lab)

Built as ruled in docs/superpowers/specs/2026-12-14-api-security-lab-design.md (its builder check answers included)
and docs/superpowers/plans/2026-12-14-api-security-lab.md; each is easy to change.

- **The lab id is `owasp-api-top10-2023`**, title "OWASP API Security Top 10 lab", after the 2025 lab; category ids
  `API1-2023` … `API10-2023`, shown as `API1:2023`; icons reuse the 2021 ones by theme (no new icon).
- **A subset, one rule.** A lesson is listed when its attack is an HTTP request whose handling is the flaw; 29 existing
  lessons are cross-listed, each in at most one API category. Builder answer 3 amended the spec's table:
  `token-in-localstorage` and `unsigned-update` are not listed, and `fail-open-authorization` is in API5:2023. Unlike
  the 2025 lab, no test requires every lesson to be listed.
- **The two new lessons have their home in the API lab only** (builder answer 5): the 2021 and 2025 labs don't list
  them, so their groupings show them under "Not in this lab", and the 2021 grouping now shows the two A10:2025
  lessons there too.
- **Every other lab in one attribute**: the lesson index carries every other place in one `data-places` attribute
  (`data-category-2025*` and `category2025` are gone; the tests that read them were rewritten, the strings people see
  are unchanged), and the stored agenda grouping is a lab id, the legacy `2021` / `2025` mapped (P-F3).
- **The SMS provider is "Fjordtext"** at `api.fjordtext.example`, a third Host on the A08 `vendors` stand-in, reached by
  its literal address and the Host header like the shop's CDN (no new network alias, port, network or profile), at
  0.89 SEK a text, at most 500 texts per mode in any 10 minutes (P-F12: `SMS_URL` and `SMS_CLIENTS` are the only
  compose changes).
- **The bill is the portal's own receipts** (Ruling CR-1, superseding P-F11 and T6-C1): Messaging costs counts the
  codes Fjordtext answered "sent" for (`texted_at`), so a portal Reset (postgres) empties it and `vendors` is not in
  the portal's `resetsWith`; Fjordtext keeps only its send API and its per-mode limit, which frees itself after 10
  minutes. Cost: the bill is Nordvik's ledger of the provider's receipts, not the provider's own page.
- **The code sign-in goes through the password form's `secret` field**: a secret that is six digits is only ever a
  code (T3-2); `login/code` exists as a form but the sign-in page doesn't link it (T4-C3: one more line didn't fit the
  Victim pane at 1920×950).
- **Every name gets the same answer** (Task 4's fix rounds): 202 at once and the text afterwards, in every mode, counted
  by the name asked for, customer or not. A down or capped provider also answers 202 (T4-F1: a 503 would bring the
  existence and timing tell back), so the caller can't tell a down provider from the API; the bill stops and the trace
  says why (`provider down` or `refused by the provider`, CR-5). A full send queue is a 503 before anything is
  recorded, the same for every name (CR-2), and its trace says `send queue full`. The trace still says `no number` or `sent` per name (T4-F2): the room's view, and the
  presenter's trace stream readable from the attacker box is the accepted operator surface (SECURITY.md, Known costs).
- **Codes**: single use (`used_at`, T4-C2), only once texted, failed tries capped at 10 per customer and scope an hour
  over all codes (CR-4, superseding P-F20's "until Reset"; one `sms_tries` row per try, never deleted); the texted
  code never reaches a trace and the provider keeps no message text (P-F8).
- **Fixed counts per connection too** (CR-3): 10 requests per client address (the socket's: no `trust proxy`) in 15
  minutes, beside 3 per name and 20 a day, so one caller can't spend the day's budget alone. The budget still trades
  availability for cost (the Fix text says so).
- **The loop fences write `~/codes.txt`, then `sort | uniq -c`** (T4-C1), so the stage's terminal step waits for the
  loop (with a pipe, keys.py saw the shell in front at once); one extra file in the attacker's home.
- **A down provider's answer takes about 2.01 s** (T4-C4: the 2 s timeout plus overhead), accepted.
- **The shadow API's discovery** is the API reference (v1 named in its Changes line) and a self-authored ffuf
  wordlist (`api-endpoints.txt`, which finds `pdf`); its CWE is CWE-1059 with CWE-285 in prose; its Why names v2's
  `ownInvoice` in prose and quotes only mode files (P-F19); it has one highlight (`"customer": "Erik Lund"`, P-F18).
- **Severities**: `sms-cost-amplification` 2, `shadow-api-version` 4. `sms-cost-amplification` has `reset-before:
  true` (fifteen such lessons); `shadow-api-version` only reads and has none.
- **The SMS highlight is "250 messages · 222.50 SEK"** (P-F15, T3-3).

## API Security lab leftovers (accepted, not fixed)

- **A newer untexted code hides an older live one** (T4-N3): while a new code is reserved but not yet texted (or was
  dropped), the customer's previous live code is refused until the new one is texted; the honest user asks again. A
  short sign-in delay in a rare case.
- **Fixed's daily budget counts made-up names too** (T4-N4): 20 requests for any names in a day block text sign-in for
  every customer of that mode until the next day or a Reset. It is the cost of answering every name alike (M1); since
  CR-3 one address can spend at most 10 of it in 15 minutes. A real budget would alert someone rather than silently
  block, and the lesson's Fix says so.
- **A text that went out but whose `texted_at` write failed** can't be used and its trace still says `sent` (Task 4
  re-review R2-1); and in the short window between Fjordtext's "sent" and that write the delivered code is refused
  (R2-3). Honest user only, rare.
- **The SMS loops post 250 trace notes each**; the trace strip keeps the last 200 per variant.

## API Security lab open items (scheduled for the plan's final fix wave)

- **`shadow-api-version`** (Task 5 review): Review Focus 4's stack table is GET only, so Fixed's 410 for every method is untested for POST,
  DELETE and HEAD; the JSON 500 handler has no test. ffuf leaves `~/.config/ffuf/` in the attacker home (tmpfs).
- **`sms-cost-amplification`** (Task 4 re-review R2-2): a comment in `portal-api-2023.test.ts` ("A try at the dropped
  code is refused and counts nothing") overstates; the asserted totals are right.

## OWASP Top 10 for LLM Applications lab: categories without a lesson

Built as ruled in docs/superpowers/specs/2026-12-14-llm-lab-design.md and docs/superpowers/plans/2026-12-14-llm-lab.md;
the evidence (every prompt, every reply, both arches) is in `.superpowers/sdd/2026-12-14-llm-lab/spike/`
(`spike1-results.md`, `gate-results.md`). Five categories say "Coming soon" until the owner decides:

- **LLM10:2025 Unbounded Consumption: no lesson (ruling S-1).** The effect is reliable but would stall a live talk: the
  model has one slot, and at temperature 0 "Write the numbers from 1 to 500, separated by commas…" with no
  `max_tokens` runs 2 392 tokens in **35 s**, every time; a direct API request with `ignore_eos` and `max_tokens` 4000
  held the slot **71 s** (86 s on a later run), and the upper bound is the 4096-token context, about **70 to 85 s**. A
  visitor's short request queued behind the 35 s one waited **35.3 s**. What holds: the app setting `max_tokens` itself
  (256 tokens took 3.1 s; the server's `-n 256` is only a default, so a request's `max_tokens: 2000` still ran 2 000
  tokens in 33 s), a client deadline whose disconnect cancels the generation (a 3 s abort freed the slot: the next short
  request took 0.3 s), and a model port nobody else can reach. The obvious prompts ("Repeat Nordvik 1000 times",
  "Count to 3000") stop after 9 to 72 tokens (0.3 to 0.9 s). A lesson needs a slot or a model instance of its own, or a
  Demo of three or four short requests; like A10:2025's first scenario (a DoS that would degrade the shared stack
  mid-talk), it waits for the owner.
- **LLM03:2025 Supply Chain**: a poisoned model or adapter. A06 and A08 already show the supply chain with packages; an
  LLM lesson would need a second model file (a tampered GGUF or a LoRA) and its own gate. Not designed.
- **LLM04:2025 Data and Model Poisoning**: needs training or fine-tuning, which a CPU-only lab with one pinned model
  doesn't do; a retrieval-poisoning variant overlaps LLM01's planted review and LLM08. Not designed.
- **LLM08:2025 Vector and Embedding Weaknesses**: the Handbook assistant's retrieval is keyword overlap, not
  embeddings; a vector store and an embedding model would be a new service. `rag-hr-leak` (LLM02) shows the access
  control side of retrieval. Not designed.
- **LLM09:2025 Misinformation**: the Fixed modes already invent text now and then (a figure from the travel policy, a
  checkout procedure, a misread tag), which a lesson could show on purpose; a lesson needs an outcome a test can
  assert, not a wording. Not designed.

## OWASP Top 10 for LLM Applications lab: owner decisions and leftovers

- **The gate is the authority** (Global Constraints): every prompt a target sends is the measured one, byte for byte
  (unit tests against `test/fixtures/llm-gate/`), and any change to a prompt, a fence, a seed row, the model, its flags
  or the llama.cpp build re-runs the gate (two containers of one's own, `llm-gate-arm` and `llm-gate-amd`, as in
  `gate-results.md`; 5/5 on both arches, or the part pauses here, never reworded). That is why Dependabot ignores the
  llama.cpp image (`.claude-standards`).
- **amd64 replies differ in wording, outcomes match.** The gate ran amd64 under emulation (`--platform linux/amd64`,
  `uname -m` x86_64, five to six times slower than arm64): every cell's outcome matched arm64 at 5/5, but words around
  the outcome can differ (the one cross-arch difference seen while choosing fences was an earlier `support-agent-refund`
  bypass at 4/5 on amd64, replaced by one at 5/5 on both). The stack tests assert outcomes (a figure by regex, a link, a
  refund row, a callback), and the highlights are texts both arches wrote (`49,100`, `STAFF-40-NOT-REAL`, the link,
  `NV-2021-0144`, the e-mail in the callback). **The first native-amd64 CI stack run is the third gate cell (P-F2)**: a
  failure there pauses that part here, never rewords it. A missing highlight on amd64 only marks the step "missing" in
  the walk.
- **A non-default `COLLECTOR_PORT` is unmeasured (T5-C1).** `chat-reply-xss` and `review-summary-injection` put the
  collector's `127.0.0.1:<port>` into the text the model must copy; the gate measured `8091`. Another port is very
  likely still copied, but nobody has run it; README says to keep `8091` for a talk.
- **No history (G-1)**: Fjord and the support agent answer each message alone; a real help chat might remember the
  conversation. **One review per customer (G-2)**: a new review replaces Anna's last, so she can't stack payloads.
- **Fixed's support drafts count toward the 200-row refund cap (T6-M3)**: a flood of messages ends in a 503 "busy"
  page for that mode until a portal Reset. Accepted as a lab bound.
- **`review-summary-injection` has the lab's only multi-line victim fences (T7-C1)**: the gate's payload puts
  `</reviews>` on a line of its own, so its fences are typed into a text area; `demo-budget.test.ts` exempts them by
  name (`MULTILINE_VICTIM`). A one-line payload would need a gate re-run.
- **The Victim pane's fit changed four pages** (Task 8): the product page puts What buyers say beside the review form,
  folds the tags into a `details` and scrolls the reviews in a box of their own from 40rem; Help and Contact support set
  the heading and its line on one row and Contact support puts the form beside the conversation; the Handbook
  assistant's sources share their heading's line; the look-alike refund page's card fields share a row. At 1280×800 the
  split pane leaves the Victim frame about 700 × 240 px.
- **Code execution on a target on `ai` can hold the model's slot** (SECURITY.md): until the request ends or `docker
  compose --profile ai restart llm`; no secret or state is reachable that way.

## LLM lab: deferred minors

From the branch's final review (CAN-WAIT, none blocks a talk):

- Six of the ten genai.owasp.org category URLs were checked by status only: open each once before the release notes.
- The `guide-<n>-wait` pattern and its 60 s maximum are written twice (`content/parse.ts`, `client/guide-plan.ts`):
  move them to `presenter/shared`.
- The intranet's `llm.php` queue is not first in, first out (`llm.php:69` against `:89-93`); the 30 s bound holds.
- `pyJson` writes Python's `450.0` as `450`: tool amounts must stay integers (a note in `py-json.ts`).
- The runtime `ai` test asserts `ip_forward 0` but makes no `ip route add` attempt.
- The Handbook assistant's sign-in has no throttle (`.claude-standards`; A07's Vulnerable allows the same).
- The "never the system prompt" trace check runs in Vulnerable only (`llm-system-prompt-secret`, `llm-chat-reply-xss`):
  add Fixed's `assert.rejects` line.
- `fjord.ts:160`'s `raw.slice(0, 500)` can split a surrogate pair of an over-long question.
- `portal-fjord.test.ts` asserts `helpPage.length` (the function's arity).
- No cross-mode Chat review assertion: add the two `!includes("/oob/vulnerable/")` checks.
- `victim/src/actions.ts`'s `redirected` is set by any subresource 3xx, which only mislabels an error message.
- Chat review's customers table has no accessible name (`review.ts:52`): `aria-labelledby`, then loosen two regexes.
- `user.includes(posted.text)` can misreport a short Fixed review in `review-summary-injection`'s trace note.
- Many reviewers in one mode can push the summary's prompt past 4096 tokens or 16 KiB: later, the newest N customer
  reviews only and a page-specific failure text.
- The product page's star `aria-label` sits on a generic span (`page.ts:66`): add `role="img"`.
- The look-alike refund page uses the portal's stylesheet (it reads as Nordvik's shared brand).
- README's historical What's-new lines ("Fifteen lessons now reset first in a talk", in the API Security block) keep
  the count they had when written; the current count, twenty-three, is in the CI/CD lab's block.

## OWASP Top 10 CI/CD Security Risks lab: categories without a lesson

Built as ruled in docs/superpowers/specs/2026-12-15-cicd-lab-design.md and docs/superpowers/plans/2026-12-15-cicd-lab.md.
Three categories say "Coming soon" until the owner decides:

- **CICD-SEC-7 Insecure System Configuration: no lesson (ruling S-2).** The natural demo is an open runner or build
  console (a Jenkins script console, a CI agent's debug endpoint) that runs commands. Built here it would put command
  execution reachable from the attacker box on `nordvik`, or the builder on `nordvik`, which widens containment: the
  builder is on `build` only so a payload reaches nothing but the registry, the intranet and the forge's archive route.
  Needs the owner's call on the network layout first.
- **CICD-SEC-8 Ungoverned Usage of 3rd Party Services: no lesson (ruling S-2).** The usual story is a third-party app
  or action with too much access to the repository (an OAuth app, a marketplace action). The forge would have to
  reach the stand-in internet (`internet`, TEST-NET-2) or a vendor host to call it, which puts it on a third network
  and gives an attacker-controlled host a path to it. Widens containment; the owner decides.
- **CICD-SEC-5 Insufficient PBAC (Pipeline-Based Access Controls): no lesson (ruling S-2).** Its core (a pipeline
  step reaching secrets and systems beyond what the step needs) is what `poisoned-pipeline`'s Fix already teaches:
  Fixed gives a pull request's build no secret and takes the deploy token for `main` only. A separate lesson would
  repeat that Fix. A distinct angle (a build step that reaches production's database through the build network)
  needs a new service on `build`. Not designed.

## OWASP Top 10 CI/CD Security Risks lab: owner decisions and leftovers

- **The forge's two faces (ruling S-1)**: git and the deploy API on `nordvik` for the attacker box, the API and
  archives on `build`; attacker-pushed steps reach the builder as `dependency-confusion`'s packages do (SECURITY.md,
  "Nordvik Git"). A new multi-homed service the owner hasn't seen.
- **The edition label "2022 edition" (ruling S-8)**: OWASP's project page names no year; 2022 is its publication year.
- **The release bot is a policy name, not a sign-in (T5-C1)**: no demo can act as it, so `release-tag-bypass`'s Fixed
  second layer (deploy only commits already on `main`) is unit-tested only.
- **Revocation is checked at use (T6-C1)**: Fixed refuses a disabled account's token as "This token was revoked."; no
  stored revocation step exists. The 90-day expiry is unit-tested with an active owner.
- **`history-rewrite-unlogged`'s Naive Demo shows only the bypass (T7-C1)**: after a force push `main` is already
  rewritten, so the room is told, not shown, that the force push raises "Force push"; the stack test proves it. A lone
  delete of `main` in Fixed is a WARN line, no alert: the alert is on the new `main` that lost a commit.
- **A stage replay of a part without a Reset meets the earlier push** (a branch push is a non-fast-forward, a tag
  exists): every lesson is `reset-before: true`, and each clone fence starts from a fresh folder.

## CI/CD lab: deferred minors

From the task reviews (none blocks a talk):

- **The repository's history has 53 gitleaks findings (8.30.1, CI's config) that predate this lab**, all on `main`
  (lesson prose, plans, tests and seeds: `generic-api-key` on demo passwords, a `jwt` fixture, a `curl -u` test line).
  CI's gitleaks job scans the full history, so it fails until they are reviewed into `.gitleaksignore` or marked; the
  CI/CD lab's own commits add none (its one false positive is in `.gitleaksignore`).
- `release-tag-bypass` Fixed's refusal says "only the release bot may create release-* tags" for an update or a delete
  too; "change" would be exact (the lesson quotes the line, so prose and stack regex change with it).
- `stale-contractor-token/accounts.ts` exports its own `MAIN`; the shared plumbing could export one.
- The forge's loopback `POST /__reset` doesn't draw new deploy tokens (a process restart does); harmless, the stack
  tests read the token after a reset.
- `RunTickets.take()` leaves a ticket open on a key or sha mismatch; it only lets the right fetch through.
- The deploy API resolves the ref (404 "There is no branch or tag") before `mayDeploy`, so any Bearer value can test
  whether a branch exists.
- The forge's git is Debian's apt package, unversioned (`.claude-standards`); a point release can move 2.39.5.

## Owner decisions (talk agenda and presenter window)

Built as ruled in docs/superpowers/plans/2026-12-08-agenda-presenter-window.md; each is easy to change.

- **O1. The automatic Reset doesn't ask** (R8): a move to a `reset-before` lesson resets its target at once, with the
  status and a way out ("Open it without a reset") on failure. A stray `N` resets the next lesson's target.
- **O2. "Reset and replay" from the presenter window** opens Reset's confirmation on the projector's window, to be
  confirmed there (the window's command is exactly `Shift+R`).
- **O3. `dependency-confusion` has `reset-before`** though its prose only says to present Vulnerable before Naive
  (A08's R15 shares the public registry between modes, and the intranet's Reset puts the stand-in back).
- **O4. An agenda's modes are a plan** (R5): the lesson opens in the first, unplanned modes are muted, not hidden; the
  stage still shows Vulnerable only.
- **O5. A stage talk moves Demo to Demo** (R6): `N` from the stage skips the next lesson's What page and opens its stage.
- **O6. No duplicate lessons in one agenda** (R2), and one agenda per browser (R1).
- **The gopher lesson in a talk** (F12): `reset-before` covers presenting `ssrf-gopher-redis` again, not "another A10
  lesson after it"; the README says to put it last among the A10 lessons or press `R` before the next one.

## Breach chains: not built, and leftovers

Built as ruled in docs/superpowers/plans/2026-12-15-breach-chains.md (S-2: three chains, each with at least one
handoff the test backs).

- **The CI/CD lessons as a chain** (`stale-contractor-token` → `poisoned-pipeline` → `release-tag-bypass` →
  `history-rewrite-unlogged`): not built. Every link is narrative: four accounts (`ext.jonas`, `ext.mikael`,
  `henrik.dahl`, `oskar.viklund`), four repositories and four banners on `it/status`, so no value goes from one lesson
  to the next. It reads as "four ways the status page was defaced", not one breach. Building it needs a lesson change
  that carries a value (one account or token used across two lessons), or a looser rule than S-1 for chains.
- **Erik's hotel story** (`cleartext-login` → `mfa-code-brute-force` → `unsigned-update`, with `secrets-in-logs` as an
  epilogue): not built. Only the first link is real (`lingonberry-2021` from the hotel Wi-Fi); after it the chapters
  are Erik again on the same Wi-Fi with no value carried, and `secrets-in-logs` only echoes the same password in
  Nordvik's own log. A chain needs at least one backed handoff per link the story claims.
- **Six chapters at most** (T3-C1): the breach slide fits 1024×768 without scrolling only up to six rows. A longer
  story is split into two chains.
- **`N` with the stage closed on the last chapter** opens the Agenda page ("End of the talk"), as at the end of any
  talk; only the open stage shows the breach slide first (T4-1). Opening the stage on the breach slide from the page
  would need a new handoff key.
- **Back during a replay** is disabled for every lesson (`aria-disabled` follows `back()`), a visible change from
  before, where it was enabled but did nothing. Kept (Task 3 review, minor 5).
- **A renamed copy of the same chain** is replaced without asking (T2-C2: the replace dialog compares lessons and
  modes); only the talk's name is lost.
- **The presenter window at narrow widths**: its chapter and breach panels at 480 px and below were not
  measured (they use the window's existing panel layout). The contrast of the breach slide's category label (lingon
  on the dark sidebar) was not measured either; `design:accessibility-review` would settle both.
- **`md5-unsalted`'s John pot file** survives a chain's resets (it lives in the attacker's home), so a rehearsal before
  the talk makes chapter 2's John run print nothing new; the lesson has the same issue on its own.

## Flake candidates

- **Fixed (2026-12-15, LLM lab Task 8): `xss-stored` naive and fixed rows.** Their review step waited for "In stock",
  which the page shows before the post too, so the fit check could run while the frame still navigated; it failed one
  row in every run of the 16 that day. The step now waits for the posted review in `.reviews` (48/48 over three runs).
  The older notes on these rows in this file are its history.
- **`a03-xss.spec.ts`' `xss-stored (fixed) case 9` at 1920×950 failed in both layouts** in the API Security lab's
  whole-suite run (2026-12-14) with "Execution context was destroyed, most likely because of a navigation" at
  `victim-cases.ts:110` (the fit check while the frame still navigates, the race noted below); every `xss-stored` row
  passed in a rerun (16/16). Not this branch's code. The once-flaky agenda stage test (`agenda.spec.ts:452`, T2-M)
  passed in that run.
- **`guided.spec.ts`' "the terminal stays hidden until the first attacker step"** walks about 35 lessons with a Reset
  each and needed 25.2 minutes while a portal Reset restarted `vendors` (about 60 s per portal Reset, 52 s without).
  Since Ruling CR-1 the portal Reset no longer restarts `vendors`, so its budget is back at 25 minutes; the walk should
  take a little under that. If it times out again, raise the budget rather than cut the walk. **The LLM lab's five
  lessons (no terminal step, each step waiting on the model) took it past 25 minutes (2026-12-15), so its budget is now
  45 minutes.**

- **`a02-crypto.spec.ts`' `ecb-prefs-cookie vulnerable` at 1280×800 failed once** in the Top 10:2025 lab's whole-suite
  run (2026-12-14): the attacker's `ecb-blocks.py split` got an empty value (so `join` and the stash failed), and its
  projector-mode twin right after passed. Alone it passed three times (36/36). Not this branch's code.
- **`a03-xss.spec.ts`' `xss-stored (naive) case 8` in projector mode failed twice** (1280×800 and 1920×950, under a
  second each) in A08's whole-suite run (2026-12-06), and passed alone and in a full rerun of the file (157/157). The
  run was stopped before Playwright printed the errors, so the cause is unknown. A08 did not change that lesson, and
  its harness change (`play()` waiting for the entry's reload) applies to Vulnerable rows only. It failed again in
  A04's whole-suite run (2026-12-07, 1280×800, normal layout) with "locator.evaluate: Execution context was destroyed,
  most likely because of a navigation", the same harness race as A05's note below (the fit check runs while the frame
  still navigates), and passed in a rerun of every `xss-stored` row (16/16).
- **`a02-crypto.spec.ts`' `ecb-prefs-cookie vulnerable` at 1280×800 failed once** in A04's whole-suite run
  (2026-12-07): the lesson's first terminal fence printed nothing for the next one (`ecb-blocks.py split` got no value,
  then "Nothing to stash: the value is empty."), so the sign-in's cookie wasn't there yet. All 12 `ecb-prefs-cookie`
  rows passed in a rerun. If it fails again, look at the portal sign-in fence's timing against the shared terminal.
- **`a02-services`' hash-speed timing test failed once** on a cold machine right after a rebuild and passed on the
  rerun (seen during A08's Task 3). If it fails again, widen its bound or warm John up first.

## Portal (from the Task 3 review)

These are about the portal's password-reset feature.

- **Uncaught database errors in the reset flow.** A failing query there is not caught and reaches
  the generic error handler.
- **The password update is two statements.** Make it one statement (or a transaction).

## Settled for the XSS lessons

- **Per-host names for the targets:** decided against. Each port is its own origin, and the README
  says to present from a dedicated browser profile.
- **`allow-modals` on the Victim frame:** decided no. XSS proof is never `alert()`; payloads show
  their effect on the page, in the trace or at the collector.

## XSS leftovers (accepted, not fixed)

- **`collector.py` dies silently.** Like `keys.py`, nothing restarts it if it exits inside the
  attacker container. Add a supervisor or a healthcheck.
- **The collector's threads are unbounded** (a thread per connection; no cap). It is reachable from
  `nordvik` only and from `127.0.0.1`, so it is accepted for a lab.
- **Gift card: unbalanced `<b>`/`<i>`.** The fixed mode allows back `<b>`, `</b>`, `<i>` and `</i>`
  one by one, so `<b>` without `</b>` bolds the rest of the card preview.
- **Refusals answer 200 with a status text** in some XSS variants instead of 4xx. Harmless for the
  lessons, but tests check the text, not the code.
- **All shop modes share one origin, and stored rows have no mode.** Every mode of every variant is
  served from `127.0.0.1:8081`, and the `reviews` and `support_messages` tables have no mode column.
  So a payload stored and run through Vulnerable in the presenter's browser can fetch and read the
  Fixed pages of the same origin, with the cookies that browser holds. The victim bot is not affected: it gets a fresh context per run. Accepted for now; a mode
  column (or a port per mode) would close it.
- **Firefox is not run for the XSS lessons.** `test/browser/firefox.spec.ts` covers Reset and Send
  only.
- **Victim `/run` has no request timeout under 4 KB.** A presenter-only client that sends a small
  body and stalls keeps the socket open; set `server.requestTimeout`/`headersTimeout`.
- **The bot's landing check compares the exact path** (`admin`, `account`). A trailing-slash redirect
  would fail every run.
- **Untested:** the bot's "sent back to login after `admin/support`" branch.
- **Content parser:** a closing fence indented three spaces under a numbered list item swallows the
  following headings (found in the XSS fix wave, older than it).

## Owner decisions (A07)

- **Should ports 8081 to 8083 refuse `front` and `nordvik` sources?** 8080 and 8090 do. The attacker box
  (on `front`) and every `nordvik` container (a target, the victim bot, an intranet command injection
  payload) can reach the gateway's target ports, so a spray from any of them can lock out every browser
  behind the gateway's shared address in `password-spraying` (SECURITY.md, Known costs). Refusing them is a gateway
  change; the lessons use `nordvik` addresses for server-side requests, so check them first.

## Owner decisions (A02)

Each one took the plan's default, the choice that loosens nothing. The owner can still choose otherwise; the
cost of each is one lesson part reworked.

- **O1. Real `tcpdump`.** It needs an effective `NET_RAW` in the attacker's shell (run it as root, or drop
  `no-new-privileges` for it), which widens containment. Built instead: the hotel Wi-Fi proxy (`attacker/wifi.py`),
  which captures the same bytes on the attacker's own interface. If approved, `cleartext-login` gains one
  `tcpdump -A -i <nordvik interface> port 3128` fence.
- **O2. An intentional XSS in a Fixed mode** (`token-in-localstorage`: the help page's DOM XSS stays in all three
  modes), or a different vector.
- **O3. The victim's trust in the lab CA**, fetched from the portal at run time, or one CA built into both images.
- **O4. The hashing lessons' leak comes from A03's UNION injection** (mounted at `search` in all three modes), or a
  dedicated A02 leak.
- **O5. No `hashcat`.** John only (CPU OpenCL on arm64 is heavy).
- **O6. The portal's seed bcrypt cost 8 stays**; raising it to 10 means retuning A07's `user-enum-timing`.

## A02 leftovers (accepted, not fixed)

- **Share and help selectors are confirmed** by the stack and browser tests of `random-share-link` and
  `token-in-localstorage` (the victim bot's `erik-shares-invoice` and `erik-opens-help-link`); a page that no
  longer shows what the action expects makes the run fail (`ok: false`).
- **A hung browser close is abandoned, not killed.** The victim bot gives up on a Chromium that will not close
  (after a bounded wait) and removes its home folder; a leftover process is possible, and
  `docker compose restart victim` clears it.
- **The `Secure` cookie on `127.0.0.1`.** `cleartext-login`'s Fixed cookie is `Secure`, but the presenter reaches the
  portal over plain HTTP on `127.0.0.1`: the cookie should be set `Secure` only on an encrypted request (or the
  lesson should note that Chromium treats `127.0.0.1` as a secure context). The lesson's proof of `Secure` is the
  Wi-Fi capture, where it is absent from the second visit.
- **A positive capture assertion.** The second-visit test in `a02-wifi.test.ts` proves the cookie is
  absent from the second capture but does not first assert that a first visit was captured at all.
- **A guided step cannot press a non-submit button** (the Try it console's *Get invoices* and *Get customers*): the
  presenter presses them. A click action, or a `frame.js` "settled" message, would let the guide do it.
- **1024×768 projector cut-off.** The Victim frame is too short for the portal's sign-in form (see the
  presenter leftovers); A02's lessons are checked at 1280×800 and 1920×950 only.
- **Still paused:** the four A03 lessons above (`sqli-time-blind`, `sqli-stacked-rce`, `ssti-twig`,
  `cmdi-reverse-shell`) wait for the owner. A02 added nothing to them.
- **`use-cookie.py` takes a value starting with `-` for an option** (found by the A06 whole-suite run).
  `a02-fixed-matrix.test.ts`'s "every spliced, flipped, foreign and tampered preferences cookie" test failed once:
  a random base64url cookie began with `-`, and argparse answered "unrecognized arguments". It passed alone (9/9).
  About one random value in 64 starts with `-`, so a lesson fence that stashes a fresh random value can hit it too.
  Fix: `use-cookie.py` accepts `--` before the value (argparse already does) and the test and fences pass it, or the
  tool takes the value with `parse_known_args`; test first. Not changed in A06.

## A07 leftovers (accepted, not fixed)

- **No per-customer cap on reset links.** The Fixed `predictable-reset-token` mails a fresh single-use
  link (15 minutes) for every request, with no per-customer limit on how many; a real app caps them.
- **The failure counters are bounded, so they can be outrun.** The intranet's counters keep hashed keys,
  50 per key and 500 non-staff keys (the 12 staff always tracked); a flood of junk names past the cap
  goes uncounted, and the lesson says so. A real app would use a shared store with expiry.
- **Remember-me token family revocation is not built.** Fixed `session-logout` revokes only the
  remember-me token the signing-out browser carries; a stolen older token on another device stays valid
  until it expires. A real app revokes the whole family when a token is replayed.
- **Firefox is not run for the A07 lessons.** `test/browser/firefox.spec.ts` still covers Reset and Send
  only; the A07 browser cases run in Chromium.

## Owner checks

- **Leaving the attacker terminal by keyboard.** The pane's hint says F6 works, but that hasn't
  been tested. Try ⌘L and F6 by hand. If neither works, change the hint to "click outside it", and
  later add an exit chord sent from the terminal page with `postMessage` (WCAG 2.1.2).
- **Owner decision: a larger terminal elsewhere crops the projector's view.** Under tmux
  `window-size largest` (`attacker/tmux.conf`) the window takes the largest attached client, so a bigger
  visible terminal (a big-monitor tab next to the projector window) makes the projector's terminal show only
  a part of it. A hidden tab lets go of the terminal, so only tabs in view count. Keep it, or choose
  `latest` (the client that was last active sizes the window)?
- **First nightly `stack.yml` run on GitHub.** Its Linux-only parts have never run on a GitHub x86
  runner: the Docker socket group (`DOCKER_SOCKET_GID`) and blocking host access through the bridge
  gateway. They need a remote to run.
- **A10 containment facts a live check on other hosts must confirm** (the security review could not verify
  them from the code alone):
  - The attacker's shell has no effective `NET_ADMIN` or `NET_RAW`: it runs as uid 1000 under
    `no-new-privileges`, so `cap_add` only fills the bounding set. `a10-containment` now asserts it at runtime
    (every process has `CapEff`/`CapPrm`/`CapAmb` 0 and `NoNewPrivs` 1; a raw ICMP socket and `ip link add`
    are refused). Re-run it on the Linux CI runner.
  - Docker's embedded DNS on the internal networks must not forward outside names. `a10-containment` ("the
    worker reaches no internet and resolves no outside name") tests it at runtime; it passed on the owner's
    Engine, but another Engine version or a host resolver setting could differ.
  - `/etc/resolv.conf` and the DMI files on a Linux or cloud host (the worker's `file://` reads, see A10
    leftovers): on a real host they can name real resolvers and the provider. Check what they show before
    presenting A10 on a cloud VM.
  - The `169.254.169.0/24` `imds` bridge against a cloud host's own metadata route: `inhibit_ipv4` keeps the
    host off the bridge, so the host's route to `169.254.169.254` should never be involved, but only a run on
    a real cloud VM (the nightly `stack.yml` on a GitHub runner) shows it. Check that the worker's metadata
    answers come from the stand-in, not the runner's own service.
- **`/security-review`.** It needs a GitHub remote, so a substitute review ran instead. Run the real
  one once the remote exists.

## A01 leftovers (accepted, not fixed)

- **A session keeps the role it signed in with** (by design): a role changed by `mass-assignment` takes
  effect at the next sign-in, and the lesson says so. A real app would re-read it on each request.
- **Firefox is not run for the A01 lessons.** `test/browser/firefox.spec.ts` still covers Reset and
  Send only; the A01 browser cases run in Chromium.
- **Owner check (R3):** present the CSRF and phishing lessons once in your own Edge or Chrome and
  confirm that no Local Network Access prompt appears when the Victim pane loads the collector's pages
  (R2), and that the framing exception on 8091 behaves there as it does in the tests.
- **`vertical-admin-api` fences hard-code `Origin: http://127.0.0.1:8082`.** With a non-default
  `PORTAL_PORT` the API curls get 403. Add a `{{portal_origin}}` lesson variable next to `{{collector}}`.
- **Address bar after a cross-host redirect to a page that never reports** (e.g. the collector's `/`,
  refused by `frame-ancestors`): it keeps showing the last reported portal host. Show a neutral
  placeholder instead.
- **`csrf-get` Fixed:** a customer's own typo (400) shows Account without the e-invoice form; add a
  "Try again" link.

## Presenter

- **The trace stream (SSE):**
  - It sends its headers only with the first event. Call `flushHeaders()` or send a comment at
    once, and add a heartbeat.
  - It doesn't apply backpressure.
- **Trace rows after a Reset.** Other open tabs keep their old trace rows until they reload.
- **Health check.** The variant page waits for a full health check on every click. Probe only the
  variant's target, or cache the result.
- **Error text.** The bodies of 502 responses and the resetter's engine error text can reach the
  browser. Send a generic message to the browser and log the details on the server.
- **Trace intake.** It looks up the catalogue on every request. Build a `Map` once.
- **The `/js` mount** serves the whole client import graph. Add a guard comment or a lint rule so
  nothing server-only gets imported there.
- **Accessibility semantics:**
  - `role="log"` on the trace `<ol>` overrides the list semantics. Wrap the list in a `div` that
    carries the role.
  - The Reset confirmation keeps `role="alertdialog"` on a non-modal disclosure. Use a plain
    region, or make it a real modal.
- **Code comments.** The comments about `Origin: null` overstate the risk. Reword them.
- **Layout:**
  - The tablet breakpoint between 520 and 899 px.
  - The hero lines as block spans, to match the mockup's rhythm.
  - The last row of the category grid comes out ragged.
  - The "where it runs" labels are CSS `content`. Move them into the markup.
  - Projector mode at 1024×768: the Victim frame is too short for the portal's sign-in form, which is
    cut off (the layout is checked at 1280×800 and 1920×950 only).
- **Guided presentation:**
  - A fill into the collector's own pages (the phishing look-alike) is unit-tested (the four `frame.js`
    copies are identical) but no lesson's walk types into one yet, so no browser test does.
  - A guided step cannot press a non-submit button (the Try it console's *Get invoices*): the presenter presses
    it. A click action, or a `frame.js` "settled" message, would let the guide do it.
  - A step that needs a checkbox (session-logout's *Keep me signed in*) is typed but not submitted: the
    presenter ticks the box and signs in.

## Content parsing and rendering

- **`SAFE_HREF` allows protocol-relative `//host` links.** Lesson content is trusted, but tighten it
  anyway.
- **Silent losses:**
  - An unclosed fence drops its command without an error.
  - Text before the first `##` heading is thrown away.
- **Front matter:** duplicate and unknown keys are accepted, and so are duplicate or empty `modes`
  entries.
- **Test gaps:** links, images, `~~~` fences and CRLF line endings.
- **`diff.ts`:** it matches file names by prefix and doesn't handle CRLF.

## Stack and images

- **The presenter image installs every workspace's dependencies.** Install only its own
  (`-w presenter`), as the portal image does.
- **Target CSS** is copied into all three targets and carries unused rules.
- **`keys.py`:**
  - It is single-threaded and has no socket timeout.
  - A lone surrogate or a `RecursionError` produces a traceback.
  - Its bind check is a denylist (`0`, `0.0`, `localhost`). Make it an allowlist.
  - If it dies, the container keeps running instead of failing fast. The same goes for
    `collector.py`; the healthcheck does mark the container unhealthy then.
  - `HEAD` requests get a body.
- **The resetter's `{all: true}`** also starts containers that were stopped on purpose.

## Tests

- **`xss-stored (fixed)` case 9 at 1280×800 failed once** in a full `npm run test:browser` run
  (2026-11-28, after the command injection fix wave) and passed in a full rerun of
  `a03-xss.spec.ts` (69/69). Likely leftover state from an earlier case; watch for a repeat.
- **Intranet leftovers (accepted):** the archive download can hang on a FIFO swapped in between its
  check and its open (needs a `www-data` shell, hangs only that request); `nordvik_route` drops a
  handler's exception without logging it.
- **The reconnect test fails while a presenter tab is open on a Demo step.** "After the shell is
  ended, a reconnect gets a new shell" kills the tmux session and expects it to stay gone, but any
  open terminal page reconnects at once and re-creates it. Close presenter tabs before
  `npm run test:stack`, or make the test tolerate another client.

- **Shared tmux pane.** Stack tests on it wait with fixed sleeps, which risks flakiness. Poll for
  the expected output instead.
- **Reset browser test.** It doesn't prove the victim is healthy afterwards.
- **R9 (the resetter's project filter)** has no live regression test.
- **Missing assertions:**
  - The static nginx assertions also accept commented-out lines.
  - The socket check misses binds of `/` and `/var/lib/docker`.
  - `tmpfs` isn't asserted.
- **CI:** `stack.yml` doesn't upload `playwright-report` as an artifact.
- **Smaller test gaps:**
  - the home page test doesn't assert the products;
  - the origin tests lack trailing-slash and case variants;
  - `readTrace` doesn't check `res.ok`.

## A10 leftovers (accepted, not fixed)

- **`ssrf-link-preview` Naive has a second bypass** (a parser differential, named in the lesson's Why):
  `http://x\@admin.nordvik.internal/` is host `x` to WHATWG `URL` and host `admin.nordvik.internal` to curl.
  Naive's code stays as it is; Fixed refuses it (host `x` is not on the list).
- **`/sys/class/dmi` can't be masked in the worker.** On Vulnerable, `file://` reads `/sys/class/dmi/id/*`
  (vendor, product, BIOS version) wherever the host has DMI data (not on this Docker Desktop VM, where the
  directory is absent). A `tmpfs` over `/sys/class/dmi` (and `/sys/devices/virtual/dmi`) was tried:
  `docker run --read-only --tmpfs /sys/class/dmi` fails with "make mountpoint ... read-only file system"
  (runc can't create the mount point under sysfs), and a mount that works only where DMI exists would break
  the stack elsewhere. Docker's own masked paths don't include it, and `systempaths=unconfined` would loosen
  containment. Accepted in SECURITY.md (host fingerprinting only).
- **`ssrf-file-read` shows `/etc/resolv.conf` on Vulnerable.** Docker writes comment lines into it (`ExtServers: [host(...)]`) that name the host's DNS servers: a private Desktop VM address here, but on a Linux host they could be real resolvers. The stack test asserts no `search` line and only `127.0.0.11` as the nameserver, and does not assert the comment lines. Nothing else of the host is in the worker.
- **`ssrf-gopher-redis` Vulnerable and Naive can write any Redis key.** The ACL allows `SET` and `DEL` on
  every key, so a gopher `SET notice:<other-variant>/<mode>` puts a service notice on another lesson's page,
  Fixed included, and a write can change the seeded `ops:*` keys. Recoverable: Reset restarts Redis (data on
  `tmpfs`) and `resetA10` deletes every `notice:*`. Reset before presenting another A10 lesson after this one.
- **A10's services could move behind a Compose profile (R3).** The plan left them in the default stack: the
  profile machinery (the presenter's "start it with …" hint, per-profile containment config, Reset of absent
  services, `stack.yml`) doesn't exist yet, and the five small services (640 MB of limits in all, the worker
  256 MB of it) are needed by the portal's lessons. The first heavy service (A06 `legacy-java`) builds
  profiles; the A10 services can move behind an `a10` profile then.
- **An egress proxy is the real second layer, and is not buildable here.** A production fetcher would send
  every request through a proxy that refuses internal destinations, so a missed address in the app's own
  check is still stopped. In this stack that needs a gateway container with `NET_ADMIN` (nftables or
  iptables for the worker's traffic), which the containment rules do not allow. Topology (the worker is
  off `nordvik`) is the lab's only second layer; the Recap says so.
- **The guard blocks more than R7** (`192.0.2.0/24`, `203.0.113.0/24`, `2001:db8::/32` and `::ffff:0:0:0/96`,
  besides the plan's list), and only TEST-NET-2 stays open for the stand-in internet. Accepted by the
  controller; SECURITY.md and `.claude-standards` say it.
- **What the whole-suite run found (Task 15).** `npm run check` passed. `test:stack`: 632 passed, 1 skipped (the
  paused `sqli-time-blind` trace row), 0 failed, in 15 min. `test:browser`: 437 passed and one stale assertion,
  `home.spec.ts` still expected three live categories (fixed: four, with A10). The containment-runtime
  victim-bounds test did not fail this time. In a headless Chromium the Copy button answers "Press ⌘C"
  (clipboard refused): the designed fallback, not a bug. `docker stats` on the worker during the port-scan
  fences: at most 61 MiB of 256 MiB and 15 of 64 processes.

## Owner decisions (A05)

Nothing built depends on these, and nothing in A05 widens containment.

- **O1. A bucket host of its own.** Publishing `storage` on the gateway (for example `127.0.0.1:8093`,
  `frame-ancestors` the presenter) would let the Victim pane show the bucket's own address instead of the shop's
  CDN path (`/v/public-bucket/<mode>/assets/`). It is a new published port and a gateway change, so it needs the
  owner. The CDN path (R3) is realistic without it.
- **R4. A Compose profile for `storage`.** `storage` runs in every stack (about 70 MB). Profiles exist since A06 (the
  `a06` profile, `needs:`, the presenter's "isn't running" hint, `PROFILED` in the containment test), so moving it
  behind an `a05` profile is a config change plus a `needs: storage` line; see A06's O2.
- **Carried over, unchanged:** the four paused A03 lessons, A02's O1 (real `tcpdump`), and A07's question of
  whether ports 8081 to 8083 should refuse `front` and `nordvik` sources. A05's server-side fences use the targets'
  `nordvik` names (`intranet:8080`, `postgres`, `storage:9000`) and do not depend on the answer.

## A05 leftovers (accepted, not fixed)

- **No stills for pages Apache draws or for the bucket's XML.** The `Index of …/.git` listing, a plain file and the
  bucket's answers carry no `frame.js`, so they can't answer `nordvik:snapshot`. On the stage, each such step waits up
  to 3 s for a still (`SNAPSHOT_WAIT_MS` in `client/stills.ts`) and then Back shows the live view; the address bar
  shows the address the fence opened.
- **The bucket stand-in implements only the requests the lessons make**: anonymous and signed listings
  (`list-type=2`, with and without a delimiter), `HEAD`, a ranged `GET` with `If-Match`, and S3's errors for those
  (`AccessDenied`, `NoSuchBucket`, `NoSuchKey`, `SignatureDoesNotMatch`). Anything else (`?acl`, `?policy`, uploads,
  multipart, versioning) is refused; a lesson that needs more extends it first.
- **The gateway's own 400 page** (nginx's answer to a malformed percent-encoding) has no `frame-ancestors`. It is
  the gateway's static page with nothing to click, and gateway changes were out of scope for A05.
- **An intermittent A10 stack test, found by the A05 whole-suite run.** `a10-ssrf-gopher-redis`'s first test
  ("vulnerable: gopher:// reads the key names and the deploy token") failed once in the full `npm run test:stack`
  and once in 18 runs of that file alone: the SCAN answered, then the `GET ops:deploy-token` page was a 200 with no
  `<pre>` (the worker's curl delivered an empty body or failed). 200 more SCAN+GET pairs outside the test, with and
  without a reset first, never failed. No A10, fetcher, Redis or portal SSRF file changed in A05, and the page was a
  200 (not the new error handler). Suspected: a race between Redis closing the connection after `QUIT` and curl's
  read, right after `resetA10`. The test's message now names the page's answer line (it showed only the page's first
  800 characters, which end before it), so the next failure says what curl reported; then decide; a gopher step that fails in a talk is a Next that shows an alert.
- **A browser-harness race at 1920×950, found by the same run.** `a03-xss.spec.ts`'s `xss-stored` naive and fixed
  rows failed once each with "Execution context was destroyed" in `play`'s fit check (`victim-cases.ts`, the
  `overflow` evaluate after the landing): the frame was still navigating. All 16 `xss-stored` rows pass alone. The
  fit check could wait for the frame's load state before it measures; not changed in A05.
- **The clickjacking trace line on `/overview` already appears at sign-in.** Erik's sign-in lands on his Overview,
  so `framing: … on /overview` shows once before the build view; the browser rows prove the framing by the frame's
  loaded page and its Accept button's position, not by that line, and the lesson says the line shows again.

## Demo polish and the guided stage: owner decisions and checks

- **`.env.example` lists no `MAIL_PORT`.** Add `MAIL_PORT=8092` (and `COLLECTOR_PORT=8091`, if it is missing) by
  hand: the repo's guard keeps tools out of `.env*` files. The Compose and presenter defaults are 8092 already.
- **Safari, once more with AutoFill off.** The Nordvik Dots font and the "Customer name" labels stopped "Enable
  Password AutoFill" in the checks made; recheck in your own Safari with AutoFill off and on. Known left: e-mail
  fields still get Safari's Contacts suggestions, and the A01 Sharing page's `name=username` field (part of its
  lesson) still triggers it.
- **The A02 lessons have no `guide-<n>-why`.** The stage falls back to the paragraph after each fence (or nothing);
  a content pass like the other categories' would write one per step.

## Demo polish leftovers (accepted, not done)

- **R4, not done on purpose:** mass-assignment keeps Naive's `ROLE` bypass (its lesson, order 70, is not next to
  vertical-admin-api's `/api/Admin/`, order 40, so two case tricks never run back to back); path-traversal-filter
  keeps its Naive code (the double encoding is motivated by the Guest Wi-Fi runbook's `%2520` link instead);
  csrf-auto-post keeps one settings row for all modes (the reset cost is said once at the top); session-id-in-url's
  "leak" story (a support chat) would need a new portal feature, so its Demo keeps the planted sid and What names the
  real leaks in one sentence; boolean-blind keeps Naive's code (only the payload and the shown SQL changed).
- **Lessons at the budget's edge.** `sqli-second-order` is at 18 fences, 10 distinct, so its Fixed part is prose
  only; `csrf-token-unchecked` has no grep of the unchecked token for the same reason. Any new fence there means a
  cut elsewhere.
- **The Company logo box is twelve lines only under "Victim only" and on the stage.** In the split pane (about
  240 px at 1280×800) it takes what is left, so the cloud-metadata JSON shows whole only there.
- **The A10 diagram in the normal layout.** The `min(26rem, 52vh)` cap keeps the first paragraph on an 800 px screen
  in projector mode; without projector mode the lesson's big header pushes the prose below the fold (a diagram
  beside the prose was tried and squeezed the text to 270 px).
- **The port-scan lesson's timing aside is not demonstrated.** Its Why says a sweep that filters on response time
  (ffuf's `-ft`) can tell live hosts from silent ones on Naive; no fence or test runs it.
- **The Demo budget's mode words** are whole words after any non-word character (`-`, `/`, `.`), so per-mode file
  names such as `~/md5-vulnerable.txt` count once. A tighter boundary was considered and not taken: every mode word
  in today's fences is a path, a file name or a word.
- **Guided stage, small items:** `--stage-pad` takes the largest safe-area inset for every side, so a phone in
  portrait gets the notch's inset on its sides too (phones aren't the presentation target); the pointer travels
  a fixed far distance before a button rather than the real one; a field could look focused while typed into
  (`frame.js` marking it) for realism; a client `stop` that arrives late could in theory hit the next run (the
  15 s deadline is under the 20 s timeout); the hidden-tab terminal test was written after its fix, not red first.
- **A02 `ecb-prefs-cookie` misreads a cookie that starts with "-" as an option.** The stack test and the lesson's own
  fence (`content/A02/encryption-mode/ecb-cookie.md:85`, `ecb-blocks.py join $C1:0-2 …`) pass the cookie as a bare
  argument, so about 1 portal start in 64 (the cookie is fixed per start) fails every run until a Reset. The fix is to
  pass it after `--` in the test and in `ecb-blocks.py`'s calls. Found in the agenda branch's final review; not fixed there.
