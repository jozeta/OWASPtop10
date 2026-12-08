# Talk agenda and presenter window implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A talk becomes a planned run of lessons (an Agenda page, "Lesson n of N", N / Shift+N, the recap's Next
lesson button, an automatic Reset before a lesson that declares `reset-before: true`), and a second window on the
laptop shows the current step, its why, the speaker's notes (`notes-*` keys), the next step and the talk's clock,
following the stage over a `BroadcastChannel`.

**Architecture:**
- **Tasks 1–4, the agenda:** a pure client model (`agenda-model.ts`: storage, strict import, export, edits) and a
  pure navigator (`agenda-nav.ts`); the server renders a hidden lesson index (`data-lesson-index`) on the pages that
  need lesson facts, so the agenda needs **no new API** (R4). The Agenda page (`/agenda`) edits it; the lesson page
  and the stage read it and move with N / Shift+N; a move to a `reset-before` lesson first runs the existing
  `POST /api/reset` (variant scope, exact `Origin` as today) through a function split out of `reset.ts`.
- **Task 5, notes:** `notes-<n>` (an attack step) and `notes-what|why|fix|recap` front-matter keys, validated at load,
  rendered only by the presenter window's server view.
- **Tasks 6–7, the presenter window:** `presenter-channel.ts` (the protocol, pure and validated); the lesson page
  publishes its position (lesson id, page step, stage index and part, never lesson text) and takes three commands
  that it hands to the stage's own Next, Back and Reset and replay; `/presenter-window?lesson=<id>` is a bare page
  whose text is all server-rendered, the client only shows the right panel, the clock and the next lesson's title.
- **Task 8, content:** `reset-before: true` on the twelve lessons of R16; notes seeded in three lessons.
- **Task 9:** docs, SECURITY.md, screenshots, reviews and the whole suite.

**Tech Stack:** TypeScript on Node 24 (Express 5 presenter, erasable syntax, explicit `.ts` imports), the presenter's
browser modules (`presenter/client`, built by `npm run build:client`), `BroadcastChannel`, `node:test` (unit),
Playwright test (browser tier: Chromium, Firefox for the channel).

**Spec:** [the agenda and presenter window design](../specs/2026-12-08-agenda-presenter-window-design.md), binding.
Source of the features: `PRODUCT_RESEARCH_AND_FEATURE_ROADMAP.md` (main checkout, not committed), F1 and F5. Model plan
for shape: [stage polish](2026-12-07-stage-polish.md). Read CLAUDE.md's presenter rules, the stage paragraphs
(Layout → presenter, the G handoff `owasptop10.guide-open`, "Back shows the step as it was"), the lesson keys and
the single-key switch before Task 1.

**Numbers:** 87 lessons in 10 categories. Fixture lessons: `path-traversal` (intranet, 3 attack steps),
`sqli-auth-bypass` (shop, 4), `idor-invoice-id` (portal, 6), `log-injection` (intranet, a `reset-before` lesson
from Task 4), `ssrf-gopher-redis` (portal, 7).

---

## Global Constraints

Every task's requirements include this section.

- The presenter is not vulnerable: client text only through `textContent` / `createElement`, never `innerHTML`; server
  markup only through the `html` tag; no inline script; the CSP unchanged (no new source, no `connect-src` change).
- No third-party requests; no new published port; containment unchanged (no compose, gateway or network edit).
- The agenda "adds no server API beyond what Reset already has (exact `Origin` as today)": new routes are GET pages
  only (`/agenda`, `/presenter-window`); the only POST used is the existing `/api/reset`.
- The agenda lives in `localStorage` ("per-viewer convenience, can be lost"); every storage access in a `try`, and
  every page works (in memory) when storage throws.
- Import is validated strictly: "known lesson ids only, bounded length, no other fields".
- `reset-before: true` is the only accepted value; "ContentError on any other value".
- Speaker notes are "shown only in the presenter window, never on the stage": no notes text in a lesson page's HTML.
- `notes-<n>` is "bounded like `guide-<n>-why`" (300 characters, `WHY_MAX`), "plain text with `backticks` as code".
- The channel: "the stage is the source of truth; the window can send only "next", "back" and "reset and replay"
  commands, which the stage handles exactly as its own keys. Messages are validated (known types, bounded fields);
  nothing from the channel is ever inserted as HTML."
- Keyboard shortcuts behind the single-key switch, each with `data-keyshortcuts` (`keyShortcut()` in
  `views/variant.ts`); ← → and Esc keep working regardless.
- R1 (the Demo budget) unchanged: notes and `reset-before` are keys, not fences.
- Responsive at 375 / 768 / 1024 / 1280: no sideways scroll, touch targets at least 44 px, iPhone safe areas, nothing
  hover-only. Accessible: visible focus, logical focus order, every control labelled, status changes in a live
  region, reduced motion respected.
- No version bump (the owner numbers releases). No AI attribution anywhere; commits are "Talk agenda: …".
- Stack and browser runs only under the stack lock (CLAUDE.md, "The stack lock"), no presenter tab open. Unit work
  needs no stack. Browser runs need `npm run build:client` and a presenter rebuild
  (`docker compose up -d --build --force-recreate --wait presenter`) from this worktree, under the lock.
- Before each commit: `git status`, stage only the files the task changed.

**Rulings** (the owner said "continue with the plans and build, don't stop to ask"). Format: decision — why — cost
if wrong.

- **R1. One agenda per browser**, `localStorage["owasptop10.agenda"]` =
  `{"v":1,"name":"…","items":[{"id":"…","modes":["vulnerable","fixed"]}],"active":false}`. `active` is set by
  Start talk and cleared by End talk; "with an agenda active" means `active` and the current lesson is an item. —
  A talk is one list; several saved talks are the export files' job. — A presenter with two talks swaps files.
- **R2. The file format** (export and import): `{"format":"the-broken-lab/agenda","version":1,"name":"…",
  "lessons":[{"id":"…","modes":[…]}]}`, 2-space JSON plus a newline, file name `agenda-<slug>.json` (slug: the name
  lower-cased, runs of other characters to `-`, at most 40, default `talk`). Import refuses the whole file on any
  error: not JSON; over 16 384 bytes (`AGENDA_FILE_MAX`); `format` or `version` wrong; any key other than those (top
  level or per lesson; `__proto__` included); `name` not a string, over 80 characters (`AGENDA_NAME_MAX`) or with a
  control character; `lessons` not an array of 1 to 40 (`AGENDA_MAX_ITEMS`); an id not in the index; an id twice;
  `modes` (optional, default all the lesson's modes) empty, with an unknown mode, a mode the lesson lacks, or a mode
  twice. Modes are stored in the lesson's own order. No duplicate lessons in an agenda. — Strict, as the spec says;
  a position is then one index per id. — A talk can't show the same lesson twice.
- **R3. Stored agendas are read leniently for unknown ids only:** an item whose id is no longer in the index (content
  changed) is dropped and named in the Agenda page's status ("Dropped 1 lesson this lab no longer has:
  `old-id`."); anything else invalid in storage reads as an empty agenda. — Content moves between builds; the
  presenter shouldn't lose a whole talk for one renamed lesson. — None.
- **R4. No new API: a hidden lesson index.** `lessonIndex(catalog, config)` renders `<ol hidden data-lesson-index>` with one
  `<li data-id data-title data-category data-category-name data-target data-target-label data-modes data-stage
  data-reset-before>` per lesson (all values from the trusted catalog; `data-stage` `true` when `attackSteps` is
  non-empty, `data-modes` comma-separated) on the Agenda page, every lesson page and the presenter window. About
  15 KB per page. — The spec rules out a server API; data attributes are the presenter's existing pattern. — Page
  weight.
- **R5. "The modes to show" are a plan, not a lock:** each item keeps its modes; the lesson opens in the first of
  them; the agenda bar says "Modes: Vulnerable · Fixed"; the mode switch marks unplanned modes with
  `data-unplanned` (muted, still usable). The stage still runs Vulnerable only. — The stage's attack is Vulnerable by
  the owner's rule; locking modes would fight the 1/2/3 keys. — The owner may want a hard filter.
- **R6. Where a move lands.** From a lesson page or the Agenda page: the next lesson's step 1 (What) in its first
  planned mode. From the stage (N, Shift+N or the recap's button): the next lesson's Demo (`step=2`) with the stage
  opening there through the existing G handoff (`sessionStorage["owasptop10.guide-open"]`, set just before
  `location.assign`, after any Reset); a lesson without a stage (`data-stage="false"`) opens at step 1. Past the last
  lesson: `/agenda`, labelled "End of the talk". Shift+N on the first lesson does nothing. — A stage talk stays on
  the stage. — None.
- **R7. Keys:** `N` next lesson, `Shift+N` previous lesson (`actionFor(key, shiftKey)`: only `n` reads Shift; every
  other key keeps today's meaning), both single-key (off with the switch); the buttons always work. On the stage,
  N and Shift+N move too; → and Space on the recap still do nothing (no accidental move). — N is free; Shift+N is the
  spec's. — None.
- **R8. The automatic Reset asks nothing.** A move to a `reset-before` lesson runs `resetVariant(<that lesson's id>)`
  (the existing variant scope: its target and `resetWith`), with the status "Resetting the <target label> before
  “<title>”… the containers are restarting." in every `[data-agenda-status]` (the lesson page's bar, the stage
  bar's `[data-stage-agenda]`, the Agenda page) and `announce()`; done → navigate; 409, 504 or an error → stay, the
  status says what Reset's own texts say plus " The lesson didn't open." and a link "Open it without a reset" to the
  lesson. A second N during the reset says "Already resetting. It finishes in a moment." and sends nothing. Any
  agenda move counts (Start talk, N, Shift+N, the buttons), a plain link does not. — The lesson declares it; a
  confirmation on every move would break the flow. — A stray N resets the next lesson's target (owner decision O1).
- **R9. `reset-before`'s only value is `true`**; `false`, empty, `yes` → ContentError `reset-before must be "true"
  (leave it out otherwise)`. `VariantMeta.resetBefore?: true`. — The spec. — None.
- **R10. Notes keys.** `notes-<n>` (n as `guide-<n>`: from 1, no leading zero), at most 300 characters (`WHY_MAX`),
  only on a step of the stage's attack (`attackSteps`); `notes-what`, `notes-why`, `notes-fix`, `notes-recap`, at most
  600 characters (`NOTES_STEP_MAX`). Empty, too long, a control character, `notes-0`, `notes-01`, n past the Demo, n
  outside the attack, or any other `notes…` key (`notes-demo`, `notes`) → ContentError. `VariantMeta.notes?:
  { steps?: Record<number, string>; what?; why?; fix?; recap? }`. — The window follows the stage, which shows only
  the attack; Demo notes outside it would never show (as R7 of stage polish). — None.
- **R11. Notes never reach a lesson page or the channel.** Only `presenterWindowView` renders them (with
  `withInlineCode`); a unit test asserts a lesson page holds none of a fixture's notes text. — "Shown only in the
  presenter window"; with no lesson text on the channel there is nothing to inject. — None.
- **R12. The channel** `BroadcastChannel("owasptop10.presenter")`, protocol `v: 1`, three message types (Task 6's
  Interfaces): `hello` (window → pages), `state` (page → windows: on load, on every stage change, on
  `visibilitychange`, and every 2 s while visible), `command` (window → one page, `to` = that page's `PAGE_ID`).
  `parseChannelMessage` refuses anything but a plain object with exactly the type's keys and bounded values. A page
  acts on a command only when `to` is its own id and its stage is open, and calls `guideCommand`, which is the Next
  button's, the Back button's and Shift+R's own path (aria-disabled respected, so a command during a running step
  does nothing; replay opens Reset's confirmation on the lesson page). The window follows the newest `state` with
  `visible: true` (and keeps following that page's states, visible or not); stale after 6 s (`STALE_MS`) → "Not
  connected", controls disabled. — Same origin, no network, no server state; sandboxed stills and targets are other
  origins and can't post. — Replay must be confirmed on the projector screen (owner decision O2).
- **R13. The window follows the lesson by reloading itself:** a `state` naming another lesson id that is in the
  window's own index → `location.replace("/presenter-window?lesson=<id>")` (built with `URLSearchParams`), the followed
  page id kept in `sessionStorage["owasptop10.pw-follow"]` across the reload; an id not in its index is ignored.
  `/presenter-window` without `lesson` shows "Waiting for a lesson page…"; an unknown `lesson` is the plain 404. — All
  the window's lesson text then comes from the server. — A visible reload between lessons (about 100 ms).
- **R14. The clock** is `localStorage["owasptop10.talk-clock"]` = `{talk, lesson, lessonId}` (epoch ms or null):
  Start talk sets `talk` and `lesson` to now; a lesson page whose id differs from `lessonId` sets `lesson` = now and
  `lessonId` (agenda or not); the window shows "Talk" (or "—" before a Start talk) and "This lesson" as `m:ss` /
  `h:mm:ss`, ticking each second, and its "Restart the clock" sets both to now. — Survives closing and reopening the
  window. — None.
- **R15. Opening the window:** the stage's More menu item "Presenter window", the key `W` (single-key, any lesson
  page, stage open or not), and a link on the Agenda page; `window.open("/presenter-window?lesson=<id>",
  "owasptop10-presenter", "popup,width=960,height=720,noopener")`. No opener reference either way: the channel is the
  only link. — None.
- **R16. `reset-before` on twelve lessons:** the eleven whose prose says to reset first (`points-after-refund`,
  `gift-card-race`, `coupon-stacking`, `reset-host-poisoning`, `lodash-pollution`, `ssrf-gopher-redis`,
  `brute-force-no-alert`, `secrets-in-logs`, `attack-leaves-no-trace`, `log-injection`, `logs-deleted-after-rce`)
  and `dependency-confusion` (the spec names "A08's mode order": R15 of A08 shares the public registry between modes,
  and its Reset puts the stand-in back). — The spec's list. — An extra intranet restart before that lesson (O3).
- **R17. The window's layout is bare:** `layout(title, body, version, { bare: true })` drops the site header's nav
  and the footer (skip link, `main`, the announce region and the module stay). — A laptop window needs the space. —
  None.

## UI direction (Tasks 2, 3, 7)

Invoke `frontend-design:frontend-design` at the start of Tasks 2 and 7. Stay in Låda Glass (the vendored
`lada-glass.css` tokens and `app.css`'s own), light and dark as the presenter already does; no new font, no icon set
(the existing chevron, text labels elsewhere).
- **Agenda page:** a working tool, not a slide. At 1024 and wider two columns: "Your talk" (5/12, sticky under the
  header, its list scrolls inside) and "Lessons" (the picker, by category, a fieldset per category with its id and
  name as legend and the lesson count). Below 1024 one column, the talk first. Each agenda row: its number in the
  accent, the title, the category id in muted small caps, a "Resets first" badge (Task 4), the mode toggles as a
  small segmented group, and Up / Down / Remove as 44 px quiet buttons with full `aria-label`s ("Move CSRF via GET
  up"). The empty state names the next action ("No lessons yet. Tick lessons under Lessons to add them."). Actions
  in one row that wraps: Start talk (primary), End talk, Export, Import, Clear, Presenter window.
- **Agenda bar on a lesson page:** one slim row under the steps nav, never taller than one line at 1280 in projector
  mode: "Lesson 3 of 8 · <talk name>", then the buttons; at 375 the position line above two full-width buttons.
- **Presenter window:** glanceable from a metre away. At 768 and wider a grid: "Now" (2fr: part kicker, caption at
  `--fs-xl`, why in muted serif, notes in a tinted block at `--fs-l`) and a side column (1fr: the clock in tabular
  figures at `--fs-xl`, "Next", the agenda position, the three controls stacked). At 375 one column: clock, Now,
  Next, controls. No motion but a 150 ms opacity on a panel change, none under reduced motion.

## Review Focus

1. **Two presenter tabs** (a spare tab on another lesson, or the same lesson twice): the window follows the visible
   one, and its commands reach only that page. Owner: Task 6's browser test "two tabs: only the followed page acts".
2. **An agenda saved before a lesson was renamed or removed:** the rest is kept, the dropped id is named, a lesson
   page outside the agenda shows no bar and N there does nothing. Owner: Task 1's `readAgenda` test and Task 3's
   "a lesson not in the agenda has no bar".
3. **N pressed twice, or N then the button, during an automatic Reset:** one reset request, one navigation. Owner:
   Task 4's browser test "a second N while resetting sends nothing".
4. **Storage blocked** (a private window, blocked site data): the Agenda page edits in memory and says "This browser
   won't remember the agenda."; lesson pages show no bar; the window's clock starts at its opening; nothing throws.
   Owner: Task 1's throwing-storage tests and Task 2's browser test with `localStorage` blocked by an init script.
5. **The lesson page reloads or closes under an open window:** "Not connected" after 6 s, controls disabled, and the
   next `state` (the reloaded page's new `PAGE_ID`, same lesson, visible) reconnects. Owner: Task 7's browser test
   "reload reconnects".

---

### Task 1: The agenda model, import and export

**Files:**
- Create: `presenter/client/agenda-model.ts`, `presenter/client/lesson-index.ts`, `test/unit/agenda-model.test.ts`.

**Interfaces:**
- Produces (`agenda-model.ts`, pure, no DOM):
  - `AGENDA_KEY = "owasptop10.agenda"`, `AGENDA_FORMAT = "the-broken-lab/agenda"`, `AGENDA_VERSION = 1`,
    `AGENDA_MAX_ITEMS = 40`, `AGENDA_NAME_MAX = 80`, `AGENDA_FILE_MAX = 16_384`;
  - `interface IndexEntry { id; title; category; categoryName; target; targetLabel: string; modes: Mode[]; stage:
    boolean; resetBefore: boolean }`, `type LessonIndex = ReadonlyMap<string, IndexEntry>`;
  - `interface AgendaItem { id: string; modes: Mode[] }` (never empty, the lesson's order);
    `interface Agenda { name: string; items: AgendaItem[]; active: boolean }`; `emptyAgenda(): Agenda`;
  - `parseAgendaFile(text: string, index: LessonIndex): { ok: true; agenda: Agenda } | { ok: false; error: string }`
    (R2; `active: false`); `agendaFile(a: Agenda): string`; `agendaFileName(name: string): string`;
  - `readAgenda(storage: Storage | null, index: LessonIndex): { agenda: Agenda; dropped: string[]; remembered:
    boolean }` (R3; `remembered` false when storage is null or throws); `writeAgenda(storage, a): boolean`;
  - edits, each returning a new `Agenda` (the same object when nothing changes): `addLesson(a, entry)` (appends, all
    its modes; no-op on a duplicate or at 40), `removeAt(a, i)`, `moveItem(a, i, delta: -1 | 1)`,
    `toggleMode(a, i, mode, entry)` (no-op when it would leave none), `rename(a, name)` (trimmed, cut to 80,
    control characters removed), `setActive(a, on)`; `positionOf(a, id): number` (-1 when absent).
- Produces (`lesson-index.ts`): `readLessonIndex(root: ParentNode): LessonIndex` — reads `[data-lesson-index] >
  li`; skips an entry whose id fails `^[a-z0-9-]{1,64}$` or whose modes aren't known `Mode`s.

- [ ] **Step 1: Failing tests** in `agenda-model.test.ts` (a three-lesson index literal):
  - round trip: `parseAgendaFile(agendaFile(a))` equals `a` with `active: false`; the file is the R2 shape, keys in
    that order, ending in `\n`; `agendaFileName("CSRF & friends!")` is `agenda-csrf-friends.json`, `""` gives
    `agenda-talk.json`;
  - each R2 refusal returns `ok: false` with its text: not JSON → `That file isn't an agenda: it isn't JSON.`; 16 385
    bytes → `That file is larger than 16 KB.`; wrong `format` or `version` → `That file isn't an agenda from The
    Broken Lab.`; an extra key `"x"` (and `"__proto__"`, via `JSON.parse` text) → `"x" isn't part of an agenda
    file.`; unknown id → `Lesson 2: "nope" isn't a lesson in this lab.`; duplicate → `Lesson 3: "csrf-get" is listed
    twice.`; 0 or 41 lessons → `An agenda lists 1 to 40 lessons.`; 81-character or two-line name → `The talk's name is
    at most 80 characters, on one line.`; `modes: []`, `["sideways"]`, a mode the lesson lacks, a mode twice →
    `Lesson 1: …` texts naming the mode; an id over 64 characters is shown cut to 64 with `…`;
  - modes given out of order are stored in the lesson's order; missing `modes` → all;
  - `readAgenda`: an item with an unknown id dropped and listed in `dropped`, the rest kept; corrupt JSON or a
    wrong `v` → `emptyAgenda()`; storage `null` or a `getItem` that throws → `remembered: false`, empty, no throw;
    `writeAgenda` with a throwing `setItem` → `false`;
  - edits: `moveItem` at the ends returns the same object; `toggleMode` refusing the last mode; `addLesson` at 40 and
    on a duplicate returns the same object; `rename` strips `\n` and cuts to 80.
- [ ] **Step 2:** `node --test test/unit/agenda-model.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** both modules per R1–R3. One internal `checkAgenda(raw, index, lenient)` serves the file
  and storage (storage shape `{v, name, items, active}`); messages are plain strings (the page sets them with
  `textContent`).
- [ ] **Step 4:** `npm run check` → PASS.
- [ ] **Step 5: Commit** "Talk agenda: the agenda model, import and export".

### Task 2: The Agenda page

**Files:**
- Create: `presenter/src/views/agenda.ts`, `presenter/client/agenda-page.ts`, `test/browser/agenda.spec.ts`.
- Modify: `presenter/src/app.ts` (`GET /agenda`), `presenter/src/views/layout.ts` (nav link "Agenda" between Labs
  and About), `presenter/client/main.ts` (`initAgendaPage()`), `presenter/public/css/app.css` (an "agenda" section),
  `test/unit/presenter-pages.test.ts`.

**Interfaces:**
- Consumes: Task 1's model and `readLessonIndex`.
- Produces (server): `lessonIndex(catalog: CatalogEntry[], config: Config): SafeHtml` (R4; `data-target-label`
  from `config.services`), `agendaView(catalog, config): SafeHtml`.
- Produces (markup the later tasks and tests use): `input[data-agenda-name]` (label "Talk name", `maxlength="80"`),
  `ol[data-agenda-list]` of `li[data-agenda-item]` (each with `button[data-agenda-mode="<mode>"][aria-pressed]` in a
  `role="group"` labelled "Modes to show for <title>", `button[data-agenda-up]`, `[data-agenda-down]`,
  `[data-agenda-remove]`), `p[data-agenda-empty]`, `button[data-agenda-start]`, `[data-agenda-end]`,
  `[data-agenda-export]`, `input[type=file][data-agenda-import]` (`accept="application/json,.json"`, its visible
  label "Import…"), `button[data-agenda-clear]` with an in-page confirmation `[data-agenda-clear-confirm]`
  (`role="alertdialog"`, Cancel focused first, as Reset's), `p[data-agenda-status][role=status]`, and the picker:
  `fieldset[data-agenda-category]` per category with `input[type=checkbox][data-agenda-pick][value=<id>]` labelled
  by the lesson's title and its vulnerability.
- Produces (client): `initAgendaPage(): void` (no-op without `[data-agenda-list]`); Start talk calls
  `startTalk()` from Task 3 once it exists (this task: sets `active`, navigates to the first lesson's step 1).

- [ ] **Step 1: Failing unit tests** (`presenter-pages.test.ts`): `GET /agenda` is 200 with title `Agenda · The
  Broken Lab`, one checkbox per catalog lesson, every checkbox labelled, the hidden index with one `li` per lesson,
  no `<script>` but the module, no inline handler; the nav on every page has `<a href="/agenda">Agenda</a>`; a
  lesson title holding `<b>` renders escaped in the picker and the index.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Implement** the view and route, then `agenda-page.ts`: render the list from the model with
  `createElement`/`textContent` on every change, save on every change, keep focus on the moved row's same button
  after Up/Down (on the neighbour's Remove, or the list's heading, after Remove), and announce "Moved <title> to
  position 3." / "Removed <title>." / "Added <title>.". Ticking a lesson appends it, unticking removes it. Export:
  `Blob` + `URL.createObjectURL` + a temporary `a[download]`, revoked after the click. Import: the file's size checked
  before reading, `file.text()`, `parseAgendaFile`; success replaces the agenda (status "Imported “<name>”: 5
  lessons."), failure keeps it and shows the error. `remembered: false` shows "This browser won't remember the
  agenda." once. Start talk is `aria-disabled` while the agenda is empty. Follow the UI direction above.
- [ ] **Step 4:** `npm run check` → PASS.
- [ ] **Step 5: Browser tests** (`agenda.spec.ts`): build an agenda of `path-traversal`, `sqli-auth-bypass`,
  `idor-invoice-id` by ticking, move the third up, untoggle `naive` on one, name it; reload keeps all of it; Export
  downloads `agenda-<slug>.json` equal to `agendaFile` of what the page shows; Import of that file after Clear
  restores it; Import of a file with an unknown id shows its error and keeps the agenda; with `localStorage` blocked
  (init script replacing it with a throwing getter) the page still edits and says it won't remember; keyboard only
  (Tab from the name through the rows, Space on Up, Enter on a checkbox's label) works with visible focus; at 375,
  768, 1024 and 1280 no sideways scroll and every button at least 44 px high. Under the lock → PASS.
- [ ] **Step 6: Commit** "Talk agenda: the Agenda page".

### Task 3: Moving through the talk

**Files:**
- Create: `presenter/client/agenda-nav.ts`, `presenter/client/agenda-bar.ts`, `test/unit/agenda-nav.test.ts`.
- Modify: `presenter/client/shortcuts.ts`, `presenter/client/main.ts` (actions `next-lesson`, `prev-lesson`;
  `initAgendaBar()`), `presenter/src/views/variant.ts` (`section.lesson` gains `data-lesson`, `data-step`,
  `data-mode`; the agenda bar; the keys bar's `[data-agenda-key]`; `lessonIndex`; in `stageView` the bar's
  `p[data-stage-agenda][role=status]` and the recap's `[data-guide-next-lesson-row]` with
  `button[data-guide-next-lesson]${keyShortcut("N")}`), `presenter/client/guide.ts` (shows the stage's position and
  the recap's button from the agenda bar's data), `presenter/client/agenda-page.ts` (Start talk via `startTalk`),
  `presenter/src/views/about.ts` (N, Shift+N; the switch sentence lists N), `presenter/public/css/app.css`.
- Test: `test/unit/shortcuts.test.ts`, `test/unit/presenter-pages.test.ts`, `test/browser/agenda.spec.ts`.

**Interfaces:**
- Consumes: Task 1, Task 2's `lessonIndex`.
- Produces (`agenda-nav.ts`, pure):
  - `type Move = { kind: "open"; id: string; title: string; href: string; stage: boolean; resetFirst: boolean } |
    { kind: "end"; href: "/agenda" }`;
  - `agendaPosition(a: Agenda, id: string): { position: number; total: number } | null` (1-based; null unless
    `a.active` and `id` is an item);
  - `agendaMove(a, index, currentId, delta: 1 | -1, fromStage: boolean): Move | null` (R6; null on Shift+N at the
    first, or when the current lesson isn't in an active agenda); `firstMove(a, index): Move | null`;
  - `lessonHref(item: AgendaItem, entry: IndexEntry, viaStage: boolean): string` →
    `/v/<id>?step=<2 when viaStage and entry.stage, else 1>&mode=<item.modes[0]>`.
- Produces (`shortcuts.ts`): `ShortcutAction` gains `"next-lesson" | "prev-lesson"`; `actionFor(key: string,
  shiftKey = false)` (R7).
- Produces (`agenda-bar.ts`): `initAgendaBar(): void`, `moveLesson(delta: 1 | -1): boolean` (what N and the buttons
  call; true when it acted), `startTalk(): void` (Agenda page), `setAgendaStatus(text: string): void` (every
  `[data-agenda-status]` and `[data-stage-agenda]`), and `performMove(move: Move, fromStage: boolean): Promise<void>`
  (this task: the G handoff when `fromStage && move.stage`, then `location.assign`; Task 4 adds the Reset).
- Produces (`guide.ts`): reads `agendaPosition` once at open; the bar shows "Lesson 3 of 8" in `[data-stage-agenda]`
  (hidden at 480 px and below, CSS), the recap's button text "Next lesson: <title>" or "End of the talk", hidden
  without an active agenda; its click is `moveLesson(1)` with `fromStage` true (`guideOpen()`).

- [ ] **Step 1: Failing tests.**
  - `agenda-nav.test.ts`: next from item 1 of 3 opens item 2 at step 1 in its first mode; `fromStage` opens step 2
    when `stage`, step 1 when not; next from the last → `end`; previous from the first → null; an inactive agenda or
    a lesson outside it → null for both and for `agendaPosition`; `resetFirst` mirrors the entry (Task 4 uses it).
  - `shortcuts.test.ts`: `actionFor("n")` is `next-lesson`, `actionFor("N", true)` is `prev-lesson`,
    `actionFor("N", false)` (Caps Lock) is `next-lesson`, `actionFor("R", true)` is still `reset`; with
    `singleKeys: false` N is not handled.
  - `presenter-pages.test.ts`: a lesson page has the hidden agenda bar with `data-keyshortcuts="N"` and
    `"Shift+N"` on its buttons, `data-lesson`/`data-step`/`data-mode` on `section.lesson`, the lesson index, and
    on the Demo step the stage's `[data-stage-agenda]` and the hidden recap button; About lists N and Shift+N.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Implement.** `initAgendaBar` reads the index and the agenda, and when `agendaPosition` is non-null
  unhides the bar and `[data-agenda-key]`, writes "Lesson 3 of 8 · <name>" (the name only when non-empty), "Modes:
  Vulnerable · Fixed" (R5, and `data-unplanned` on the switch links), the next button's title or "End of the talk",
  and disables Previous on the first (`aria-disabled`). (Task 7 adds the clock's `noteLesson` call
  here.) Buttons are 44 px, wrap at 375.
- [ ] **Step 4:** `npm run check` → PASS.
- [ ] **Step 5: Browser tests** (`agenda.spec.ts`): Start talk opens `path-traversal` step 1 with "Lesson 1 of 3";
  N opens lesson 2 in its first mode; Shift+N comes back; with the switch off N does nothing and the button still
  moves; a lesson not in the agenda has no bar; on the stage of lesson 1 (projector mode) the bar says "Lesson 1 of
  3", the recap has "Next lesson: <title>", its click opens lesson 2's Demo with the stage open; the last lesson's
  recap says "End of the talk" and opens `/agenda`; the bar fits one line at 1280 in projector mode and has no
  sideways scroll at 375. Under the lock → PASS; re-run `guided.spec.ts` and `projector-layout.spec.ts` → PASS.
- [ ] **Step 6: Commit** "Talk agenda: lesson n of N, N and Shift+N, the recap's Next lesson".

### Task 4: `reset-before` and the automatic Reset

**Files:**
- Modify: `presenter/src/content/parse.ts` (`resetBefore`), `presenter/src/views/agenda.ts` (`data-reset-before`
  and the picker's and rows' "Resets first" badge), `presenter/client/reset.ts` (split out `resetVariant`),
  `presenter/client/agenda-bar.ts` (`performMove` resets first), `presenter/client/agenda-page.ts` (badge in rows),
  `content/A09/log-injection/forged-sign-in.md` (`reset-before: true`, the fixture; the rest in Task 8).
- Test: `test/unit/content-parse.test.ts`, `test/unit/presenter-pages.test.ts`, `test/browser/agenda.spec.ts`,
  `test/browser/a11y-review.spec.ts` (Reset's existing cases re-run unchanged).

**Interfaces:**
- Produces: `VariantMeta.resetBefore?: true`; ContentError per R9.
- Produces (`reset.ts`): `interface ResetReport { outcome: "done" | "busy" | "error"; text: string }`;
  `resetVariant(id: string): Promise<ResetReport>` — the existing `POST /api/reset` with `{ scope: { kind:
  "variant", id }, page: PAGE_ID }` and today's texts (409 "Already resetting. It finishes in a moment.", 504 "The
  reset is taking longer than expected; it may still finish.", `Reset failed: <error>.`, "Reset done. …"); `post()`
  uses it, keeps its own status, `clearTrace`, frame reload and the `presenter:reset` event; `resetVariant` itself
  dispatches nothing.
- Consumes: `Move.resetFirst` (Task 3).

- [ ] **Step 1: Failing tests.** parse: `reset-before: true` → `resetBefore: true`; `false`, `yes`, empty → the R9
  ContentError; absent → undefined. pages: the index's `data-reset-before="true"` for a fixture with the key, and
  the picker's badge "Resets first" (text, plus `aria-describedby` to a hidden "Resets its system before it opens").
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Implement** R8–R9. `performMove` with `resetFirst`: a module flag `moving` (a second move during it
  only says "Already resetting. It finishes in a moment."), `setAgendaStatus` with the R8 running text, `await
  resetVariant(move.id)`, then on `done` the handoff and `location.assign`; else the status, " The lesson didn't
  open." and the link (`createElement("a")`, `href = move.href`, text "Open it without a reset"); `moving` cleared in
  `finally`.
- [ ] **Step 4:** `npm run check` → PASS.
- [ ] **Step 5: Browser tests** (`agenda.spec.ts`, `page.route("**/api/reset")` to observe and hold the request):
  N from `path-traversal` to `log-injection` posts exactly `{scope:{kind:"variant",id:"log-injection"},page:…}`,
  shows the running text in the bar while held, and navigates only after the route answers 200; "a second N while
  resetting sends nothing" (one request counted, then one navigation); a 502 answer stays on the page with "Reset
  failed: …. The lesson didn't open." and the link opens the lesson unreset; from the stage the status shows in
  `[data-stage-agenda]` and the next Demo opens with the stage; one unrouted run against the real stack (intranet
  reset) lands on `log-injection`. The Reset button's existing browser tests → PASS. Under the lock.
- [ ] **Step 6: Commit** "Talk agenda: reset-before and the automatic Reset".

### Task 5: Speaker notes keys

**Files:**
- Modify: `presenter/src/content/parse.ts` (`notesMeta`, `NOTES_STEP_MAX = 600`, `VariantMeta.notes`),
  `presenter/src/content/guide.ts` (`checkNotes(variant, file)`, called from `parseVariant` after `guideSteps`),
  `content/A01/path-traversal/file-read.md` (the fixture: `notes-what`, `notes-1` to `notes-3`, `notes-fix`,
  `notes-recap`, written from the lesson's own text, see Task 8's rules).
- Test: `test/unit/content-parse.test.ts`, `test/unit/presenter-pages.test.ts`.

**Interfaces:**
- Produces: `interface LessonNotes { steps?: Record<number, string>; what?: string; why?: string; fix?: string;
  recap?: string }`, `VariantMeta.notes?: LessonNotes`, `NOTES_STEP_MAX = 600`; ContentErrors (R10):
  `unknown front matter key "notes-demo" (notes keys are notes-<n>, notes-what, notes-why, notes-fix and
  notes-recap)`, `notes-<n>: notes steps count from 1`, `notes-<n> is empty`, `notes-<n> is longer than 300
  characters`, `notes-what is longer than 600 characters`, `notes-<n> has a control character`, `notes-<n> names a
  step the Demo doesn't have (it has <k>)`, `notes-<n>: step <n> is not part of the stage's attack`.

- [ ] **Step 1: Failing tests:** each ContentError above on a fixture variant; valid keys parsed into `meta.notes`;
  "notes never reach a lesson page" (R11): for the five steps of `path-traversal` (built from the real catalog in a
  test app) no response body contains any of its notes' texts.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Implement** R10 (the key regex `^notes-(?:(\d+)|(what|why|fix|recap))$`, any other key starting with
  `notes` an error), then the fixture's notes.
- [ ] **Step 4:** `npm run check` → PASS (lesson-quotes and demo-budget unchanged).
- [ ] **Step 5: Commit** "Talk agenda: speaker notes keys".

### Task 6: The channel, with the stage as the source of truth

**Files:**
- Create: `presenter/shared/page-id.ts` (`PAGE_FORM = /^[A-Za-z0-9-]{16,64}$/`; `snapshot.ts`'s `SNAPSHOT_PAGE`
  becomes a re-export), `presenter/client/presenter-channel.ts`, `presenter/client/presenter-sync.ts`,
  `test/unit/presenter-channel.test.ts`, `test/browser/presenter-window.spec.ts` (its channel half).
- Modify: `presenter/src/snapshot.ts`, `presenter/client/guide.ts` (`stageInfo`, `guideCommand`, the
  `presenter:stage-changed` event at the end of `show()`, after `open()` and `closeGuide()`), `presenter/client/main.ts`
  (`initPresenterSync()` after `initGuide()`).

**Interfaces:**
- Produces (`presenter-channel.ts`, pure):
  - `CHANNEL = "owasptop10.presenter"`, `STATE_EVERY_MS = 2000`, `STALE_MS = 6000`, `MAX_STAGE_STEPS = 64`;
  - `type StagePart = "intro" | "attack" | "fix" | "summary"`;
    `interface StageInfo { index: number; total: number; part: StagePart; status: "todo" | "running" | "done" |
    "failed" | "none"; busy: boolean }` (`index` -1 to `total - 1`, `total` 1 to 64; `status` "none" off the attack);
  - `interface StateMessage { v: 1; type: "state"; page: string; visible: boolean; lesson: string; step: number;
    mode: Mode; stage: StageInfo | null; at: number }`, `interface CommandMessage { v: 1; type: "command"; to:
    string; command: "next" | "back" | "replay" }`, `interface HelloMessage { v: 1; type: "hello" }`,
    `type ChannelMessage = StateMessage | CommandMessage | HelloMessage`;
  - `parseChannelMessage(data: unknown): ChannelMessage | null` — a plain object (`Object.getPrototypeOf` is
    `Object.prototype`) with exactly the type's keys; `page`/`to` match `PAGE_FORM`; `lesson` `^[a-z0-9-]{1,64}$`;
    `step` 1 to 5; `mode` a `Mode`; `at` a finite non-negative number; `stage` null or exactly `StageInfo`'s keys
    with integers in range and `part` agreeing with `index` (`intro` iff -1, `fix` iff `total - 2`, `summary` iff
    `total - 1`).
- Produces (`guide.ts`): `stageInfo(): StageInfo | null` (null while closed), `guideCommand(command: "next" |
  "back" | "replay"): boolean` (false while closed; `next` = `pressNext`, `back` = the Back button's handler,
  `replay` = `setMenu(false); pressReplay()`).
- Produces (`presenter-sync.ts`): `initPresenterSync(): void` — no-op without `BroadcastChannel` or
  `section[data-lesson]`; posts `state` per R12, answers `hello`, acts on a valid `command` for `PAGE_ID` per R12;
  closes the channel on `pagehide`.

- [ ] **Step 1: Failing unit tests** (`presenter-channel.test.ts`): a valid message of each type parses; refused (null):
  an extra key, a missing key, `v: 2`, an unknown type or command, a `page` of 15 or 65 characters or with `/`,
  `lesson` with an uppercase letter or 65 characters, `step` 0, 6 or 2.5, `total` 65, `index` -2 or `total`, `part`
  disagreeing with `index`, `NaN` for `at`, an array, `null`, a string, an object made with `Object.create(null)` and
  one with a getter-free own `__proto__` key, a `stage` holding an extra key.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Implement** the module, the guide hooks and `presenter-sync.ts` (the heartbeat only while
  `document.visibilityState === "visible"`, plus one `state` on every change and on `visibilitychange`).
- [ ] **Step 4:** `npm run check` → PASS.
- [ ] **Step 5: Browser tests** (`presenter-window.spec.ts`, a second page in the same context running a
  `BroadcastChannel` listener through `page.evaluate`): opening the stage on `path-traversal` posts a `state` with
  `stage.part: "intro"`; a `command` `next` for that page's id runs step 1 exactly as the Next button (the stage's
  count changes, the step ends `done`); `next` while the step runs changes nothing; `back` moves back; `replay` opens
  the Reset confirmation on the lesson page; a command with another `to`, an extra key or the stage closed changes
  nothing; "two tabs: only the followed page acts" (two lesson pages, one command for one id). Under the lock → PASS.
- [ ] **Step 6: Commit** "Talk agenda: the presenter channel, the stage as source of truth".

### Task 7: The presenter window

**Files:**
- Create: `presenter/src/views/presenter-window.ts`, `presenter/client/presenter-window.ts`,
  `presenter/client/talk-clock.ts`, `test/unit/talk-clock.test.ts`.
- Modify: `presenter/src/app.ts` (`GET /presenter-window`), `presenter/src/views/layout.ts` (`options.bare`, R17),
  `presenter/src/views/variant.ts` (the More menu's `button[data-guide-presenter-window]${keyShortcut("W")}`
  "Presenter window", before Exit), `presenter/client/guide.ts` (its click), `presenter/client/shortcuts.ts`
  (`"presenter-window"` on `w`), `presenter/client/main.ts`, `presenter/client/agenda-bar.ts` (`noteLesson` on load),
  `presenter/client/agenda-page.ts` (Start talk also calls `startTalkClock`; the "Presenter window" link),
  `presenter/src/views/about.ts` (W), `presenter/public/css/app.css` (a "presenter window" section).
- Test: `test/unit/presenter-pages.test.ts`, `test/unit/shortcuts.test.ts`, `test/browser/presenter-window.spec.ts`,
  `test/browser/firefox.spec.ts` (one case: the window follows the stage).

**Interfaces:**
- Consumes: Task 5's `VariantMeta.notes`, Task 6's protocol, Task 1's model and index.
- Produces (`talk-clock.ts`, pure): `CLOCK_KEY = "owasptop10.talk-clock"`, `interface TalkClock { talk: number | null;
  lesson: number | null; lessonId: string | null }`, `readClock(storage)`, `startTalkClock(storage, now)`,
  `noteLesson(storage, id, now): TalkClock`, `restartClock(storage, now, id: string | null)`, `elapsed(ms: number):
  string` (`0:07`, `12:30`, `1:02:03`; negative, `NaN` or `Infinity` → `0:00`); invalid stored values read as null.
- Produces (`views/presenter-window.ts`): `presenterWindowView(catalog, config, found: { variant: Variant } | null):
  SafeHtml` — `section[data-presenter-window][data-lesson]`; the lesson's title (h1); `p[data-pw-connection]
  [role=status]`; `p[data-pw-position]` (agenda); the clock `p[role=timer][data-pw-talk]` and `[data-pw-lesson]`
  with labels "Talk" and "This lesson" and `button[data-pw-restart]` "Restart the clock"; one hidden `article
  [data-pw-panel]` per state the window can show, each with its kicker, caption, why (`withInlineCode`), notes block
  ("Notes" h3 and text, or "No notes for this step." muted) and its "Next:" line, all server-rendered:
  `data-pw-panel="page-1|page-3|page-4|page-5"` (What, Why, Fix, Recap with `notes-what|why|fix|recap`),
  `"page-2"` (the Demo with the stage closed: "The stage is closed. Press G on the lesson to open it."),
  `"intro"` (`notes-what`), `"attack-<i>"` (caption, why, `notes-<i+1>`, next caption or "The fix: <fix title>"),
  `"fix"` (`notes-fix`, next "The recap"), `"summary"` (`notes-recap`, next `[data-pw-next-lesson]`, filled by the
  client from the index: "Next lesson: <title>", "End of the talk" or "—"); the controls `button[data-pw-back]`,
  `[data-pw-next]`, `[data-pw-replay]` "Reset and replay to here"; `p[data-pw-live][aria-live=polite]`
  (`lg-sr-only`); the lesson index. Without a lesson: a `[data-pw-waiting]` panel "Waiting for a lesson page…
  Open a lesson in the other window."
- Produces (`presenter-window.ts`): `initPresenterWindow(): void` (no-op without `[data-presenter-window]`) — sends
  `hello` at load, follows per R12–R13, shows exactly one panel by toggling `hidden` (the panel id derived from the
  validated `state`; an unknown one shows the waiting panel), writes only counts, the clock and the next lesson's
  title with `textContent`, sets the controls' `aria-disabled` (stage closed, busy, stale), posts `command`s from the
  buttons and from ← → (always), Space and Shift+R (single-key switch, `readShortcutsOn`), and announces "Step 3 of
  7. <the panel's caption text>" on a panel change.

- [ ] **Step 1: Failing tests.** `talk-clock.test.ts`: the formats; `noteLesson` keeps `lesson` for the same id and
  resets it for another; a throwing storage returns all-null and doesn't throw. `presenter-pages.test.ts`:
  `/presenter-window?lesson=path-traversal` renders one `attack-<i>` panel per attack step, the notes escaped with
  `<code>` for backticks, each panel's "Next:" text, the bare layout (no `.site-nav`, no footer); `?lesson=nope` and
  `?lesson=` with an uppercase id are 404; no `lesson` renders the waiting panel; the Demo step's More menu has
  "Presenter window" with `data-keyshortcuts="W"`; About lists W. `shortcuts.test.ts`: `w` → `presenter-window`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Implement** R13–R15 and R17, then the window's look per the UI direction.
- [ ] **Step 4:** `npm run check` → PASS.
- [ ] **Step 5: Browser tests** (`presenter-window.spec.ts`, the popup caught with `context.waitForEvent("page")`):
  More → Presenter window opens `/presenter-window?lesson=path-traversal`; it shows the intro panel and `notes-what`;
  Next on the stage shows `attack-0` with its caption, why and `notes-1` and the next step's caption; the window's
  Next runs step 2 on the stage; its Back shows step 1 there; Esc on the stage (closed) disables the window's
  controls and shows `page-2`; N to the next lesson reloads the window onto it; "reload reconnects" (reload the lesson
  page: "Not connected" within 7 s, then connected with the new page, same panel); the clock ticks and "Restart the
  clock" sets "This lesson" to `0:0x`; the lesson page's HTML and its frames hold none of the notes' text; layouts
  at 375 and 1280 with no sideways scroll and 44 px controls; reduced motion: no transition on the panel. Firefox
  case in `firefox.spec.ts`. Under the lock → PASS.
- [ ] **Step 6: Commit** "Talk agenda: the presenter window".

### Task 8: Content: `reset-before` and seeded notes

**Files:**
- Modify: the twelve lessons of R16 (one line `reset-before: true` in each front matter; `log-injection` has it
  since Task 4), `content/A03/sql-injection/auth-bypass.md` (`notes-what`, `notes-1` to `notes-4`),
  `content/A10/protocol-smuggling/gopher-redis.md` (`notes-what`, `notes-1`, `notes-fix`).
- Create: `test/unit/agenda-content.test.ts`.

**Interfaces:**
- Consumes: Tasks 4–5's keys.

Rules for notes: what the speaker says or does that the slide doesn't (a question for the room, the moment to point
at the result, a timing hint, what to say if a step fails), in the lesson's own terms, no new technical claims, each
note one to three sentences, code in backticks.

- [ ] **Step 1: Failing test** (`agenda-content.test.ts`, the real catalog): the ids with `resetBefore` equal the
  twelve of R16 exactly; every lesson whose markdown matches `/reset (?:it |the [a-z ]+ )?before (?:you )?present|
  before presenting this again|only a restart clears/i` has `resetBefore` (so a new lesson saying so needs the key);
  `path-traversal`, `sqli-auth-bypass` and `ssrf-gopher-redis` have `notes.what` and at least one step note.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Write** the keys and notes.
- [ ] **Step 4:** `npm run check` → PASS (demo-budget, lesson-quotes, guide-steps unchanged).
- [ ] **Step 5: Commit** "Talk agenda: reset-before on twelve lessons, seeded notes".

### Task 9: Docs, screenshots, reviews and the whole suite

**Files:**
- `CLAUDE.md`: Layout → presenter (the agenda's modules and storage keys, the hidden lesson index, the agenda bar and
  the stage's position and recap button, `resetVariant`, the presenter window, its bare layout, the channel and its
  three messages, the clock), the lesson keys (`reset-before`, the `notes-*` keys with R10's ContentErrors), the
  shortcuts (N, Shift+N, W), and a line in the A04/A06/A08/A09/A10 notes that "reset before presenting again" is now
  `reset-before: true`.
- `README.md`: a "Planning a talk" how-to (build an agenda, export and import, Start talk, N / Shift+N, automatic
  resets, the presenter window and notes), the settings (the storage keys, defaults), the keys table; the screenshot
  grid gains "The Agenda page", "Lesson n of N on the stage" and "The presenter window", each with a caption; version
  and "What's new" unchanged in number.
- `CHANGELOG.md` under Unreleased: "Talk agenda and presenter window".
- `SECURITY.md`: the channel (same origin only; the three commands go through the stage's own handlers; every message
  validated; no lesson text crosses it; sandboxed stills are opaque origins and can't join it), the agenda import
  (strict, text only), the automatic Reset (the existing endpoint and its `Origin` check, no new API).
- `.claude-standards`: nothing new unless a reviewer finds a waiver to record.
- `docs/screenshots/`: `agenda.png`, `agenda-stage.png`, `presenter-window.png` (1280 px, light page; the stage dark).

- [ ] **Step 1:** `npm run check`; Semgrep as CI runs it → no findings.
- [ ] **Step 2:** the `responsive-reviewer` agent on `/agenda`, a lesson with the agenda bar, the stage and
  `/presenter-window` (375, 768, 1024, 1280, light and dark); `design:accessibility-review` on the same; fix what is
  real, test first.
- [ ] **Step 3:** holding the lock, no presenter tab open: `docker compose --profile a06 --profile a08 --profile a09
  up -d --build --force-recreate --wait && npm run test:stack && npm run test:browser` → all PASS.
- [ ] **Step 4:** a dry run of a three-lesson talk with the window on a second screen-sized window (1280×800 and
  960×720): every move, one automatic Reset, notes and clock seen; screenshots.
- [ ] **Step 5:** `/code-review high` on the branch, `/security-review` (the channel and the import parse input);
  act on the findings, re-run the tests.
- [ ] **Step 6: Commit** "Talk agenda: docs and screenshots".

---

## Owner decisions (flagged, not decided)

- **O1. The automatic Reset doesn't ask** (R8): a move to a `reset-before` lesson resets its target at once, with
  the status and a way out on failure.
- **O2. "Reset and replay" from the window opens Reset's confirmation on the projector window** (R12), which has to be
  confirmed there: the window's command is exactly Shift+R.
- **O3. `dependency-confusion` gets `reset-before`** (R16) though its prose only says to present Vulnerable before
  Naive.
- **O4. The modes in an agenda are a plan** (R5): the lesson opens in the first, unplanned modes are muted, not
  hidden; the stage still shows Vulnerable only.
- **O5. A stage talk moves Demo to Demo** (R6): N from the stage skips the next lesson's What page and opens its stage.
- **O6. No duplicate lessons in one agenda** (R2), and one agenda per browser (R1).
