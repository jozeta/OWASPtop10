# Guided presentation stage implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the guided presentation into a full-window "stage", like a simple animated slide show: a dark
card with the narration on the left (a perspective label, a title, one or two sentences of why, the command
read-only) and only one live view on the right (the Victim pane or the attacker terminal). A pointer moves
on a curve and clicks, and text is typed one character at a time at a human pace, in Victim fields, in the
Victim pane's address bar and in the terminal. A change of perspective is a slide transition.

**Architecture:**
- **Pace (Task 1).** One pure module, `presenter/client/guide-pace.ts`, holds every number in the design's
  "Pace" section and computes per-key delays, pointer travel times and the pointer's curve. `guide-plan.ts`
  is reworked for the stage: the pointer only goes to the right (field, submit, address bar, terminal), and
  `viewFor` says which view a step uses. `guide-state.ts` is reused unchanged.
- **Terminal typing (Task 2).** `attacker/keys.py` gets a bounded type mode on the same `POST /send`: it
  types the line key by key with the pace's delays (the same numbers as `guide-pace.ts`, a unit test runs
  both), waits, presses Enter, and can be stopped before the Enter. `POST /api/terminal/send` gains
  `{ "type": true }` (and `instant`, and `{ "stop": true }`), behind the same exact-`Origin` guard.
- **Stage shell (Task 3).** The server renders the stage (narration, bottom bar) in place of v1's guide
  card. The live panes are never moved in the DOM (moving an iframe reloads it): CSS under
  `html[data-stage]` fixes `.victim-panel` over the card's view box, and `pane-layout.ts`'s existing
  `victim`/`attacker` layouts pick the one view (the terminal is disconnected under "victim", never
  `display:none`). The stage does not write the viewer's remembered layout and restores it on close.
- **Choreography (Tasks 4, 5).** Per fence kind: typing into Victim fields with per-key delays
  (`nordvik:fill` gains `delays` and `submitDelay`), typing into the address bar (presenter-owned text,
  `textContent`), typing into the terminal (Task 2's mode), the bot's status label; and the 300 ms
  perspective transition.
- **Fit and access (Task 6), tests and docs (Task 7).**

**Tech Stack:** TypeScript (Node 24, erasable syntax only, explicit `.ts` imports), Express 5 views via the
`html` tag, browser modules built by `npm run build:client`, Python 3 stdlib (`keys.py`), `node:test`,
Playwright.

**Spec:** [docs/superpowers/specs/2026-11-29-guided-stage-design.md](../specs/2026-11-29-guided-stage-design.md).
Also read v1's plan, [2026-11-29-guided-presentation.md](2026-11-29-guided-presentation.md), and CLAUDE.md's
guided-presentation paragraph (Layout), "Keyboard around the terminal" and the presenter rules.

**Before Task 1:** the Fjordpost Mail task is running in this worktree in parallel and edits `guide.ts`,
`guide-plan.ts`, `copy.ts`, `victim-address.ts`, `frame.js` and their tests. Start only after its commit
has landed (check `git log` and `git status`: none of those files modified), and build on it. Nothing in
this plan may assume the mail origin, `MAIL_PORT` or a `victim-mail` lesson exists: `victim-mail` is
handled as an address step through the same functions Open in Victim uses for it (Task 4), and the
browser row for it skips when no lesson has one.

## Global Constraints

- **The presenter stays non-vulnerable.** Client text goes in with `textContent` only, never `innerHTML`;
  no inline scripts or styles in markup (CSS in `app.css`, the pointer's transform via `style.setProperty`
  or the Web Animations API, as v1 does); no third-party requests, fonts or icons (Låda Glass and the
  presenter's own tokens only). Server pages use the `html` tag.
- **Exact `Origin` on state-changing APIs.** `/api/terminal/send` in all its forms (send, type, stop) stays
  behind `requirePresenterOrigin`; no new endpoint is added.
- **Containment unchanged.** No new service, network, port, capability or listener. `keys.py` keeps its
  one endpoint `POST /send` on `ATTACKER_BIND:7001`; `docker-compose.yml`, `gateway/` and
  `test/containment` are not touched.
- **Terminal text rules unchanged:** one line, 1 to 4096 characters, no control characters but tab, no
  lone surrogates, in both `validateTerminalText` and `keys.py`'s `validate`.
- **Single-key shortcuts behind the viewer's switch** (`owasptop10.shortcuts`): Space and Shift+R in the
  stage are single-key and follow it, with `data-keyshortcuts`; the arrows and Esc always work.
- **Keyboard around the terminal** unchanged: the terminal frame stays `tabindex="-1"`, the pointer's
  "click" into it is decoration and never moves focus into the frame.
- **Back undoes nothing; a done step never runs twice; "Reset and replay to here" uses the existing
  Reset** (`requestReset`, the `presenter:reset` event). `guide-state.ts` is reused as is.
- **`nordvik:fill` stays the only message that changes a target page.** If `frame.js` changes, every copy
  stays byte-identical: the list in `test/unit/attacker-pages.test.ts` (four copies, five once the mail
  task has added `mail/src/public/frame.js`; use whatever that test lists).
- **Never `display:none` (or `hidden`) on a live terminal frame**: the shared tmux window follows its
  smallest client. Hiding the terminal = `pane-layout`'s `victim` layout, which sets it to `about:blank`.
- **Stack lock** for every stack or browser run and every rebuild: `mkdir
  .superpowers/sdd/guided-stage/stack.lock`, write your name into `owner`, `rm -rf` it when done or failed;
  close presenter tabs first (the reconnect stack test fails with one open).
- **Semgrep as CI runs it**, whole repo, before each commit that touches code:
  `semgrep scan --config p/default --severity ERROR --error --metrics off`.
- **`npm run check` green** before each commit (lint incl. `no-unsanitized`, typecheck, unit, containment).
- **The pace numbers** (design, owner 2026-11-29), all in `guide-pace.ts`:
  pointer travel 700 ms near to 1000 ms far, eased curve; rest 300 ms before a click; ripple, then 250 ms
  before typing; typing about 9 keys/s, ±30 % per key; +120 ms after a space or punctuation; 400 ms before
  Enter; the first 40 characters at the human pace, the rest at 25 keys/s, a long text done in about 10 s;
  the `copy:` payload all at the human pace; 600 ms after the action; transition 300 ms; reduced motion:
  pointer jumps, text at once, pauses shortened.
- No version bump (the owner numbers releases); CHANGELOG under "Unreleased". No AI attribution anywhere.

## Review Focus

1. **Type mode runs commands.** `type: true` presses Enter, which v1's Send never did. Only text that is
   exactly one of the catalog's `attacker-terminal` fences may be typed and run (Task 2's
   `lessonCommands`); anything else is a 400, even from the presenter's origin. Test in Task 2.
2. **Closing the stage mid-typing.** Esc, Exit, P or pagehide while the terminal or a field is typing: no
   further key and **no Enter or submit** happens afterwards (v1's session-token rule). Tests in Task 2
   (stop before Enter) and Task 5 (Esc mid-terminal-typing).
3. **The viewer's layout survives the stage.** A viewer on "Both" or "Attacker only" who opens and closes
   the stage gets that layout back, and `owasptop10.layout` in localStorage is never written by the stage
   (Send's and Open's `revealAttacker`/`revealVictim` are no-ops while the stage owns the layout). Test in
   Task 3.
4. **A lesson with no terminal step never connects the terminal.** No lesson today lacks one, so the rule
   is pinned by a unit test of `viewFor` over a fixture and a browser check that the terminal stays
   `about:blank` until the first attacker step. Tests in Tasks 1 and 5.
5. **A long payload or command does not hang the room.** A 4096-character terminal line ends in about
   10 s; a human-pace `copy:` payload that would exceed `fillMaxTotalMs` (120 s) falls back to the
   long-text rule; frame.js refuses delays past its bounds with `bad-message`, never types for minutes.
   Tests in Tasks 1, 2 and 4.

---

### Task 1: The pace module and the stage's pointer plan

**Files:**
- Create: `presenter/client/guide-pace.ts`
- Modify: `presenter/client/guide-plan.ts` (rework for the stage; `typingMs` moves out)
- Test: `test/unit/guide-pace.test.ts` (new), `test/unit/guide-plan.test.ts` (rewrite)

**Interfaces:**
- Produces (`guide-pace.ts`):
  ```ts
  export const PACE = {
    travelMinMs: 700, travelMaxMs: 1000, travelFarPx: 1200,
    restMs: 300, rippleMs: 300, clickToTypeMs: 250,
    humanCps: 9, jitter: 0.3, punctPauseMs: 120, beforeEnterMs: 400,
    humanChars: 40, fastCps: 25, longTextBudgetMs: 10_000, fillMaxTotalMs: 120_000,
    afterActionMs: 600, transitionMs: 300,
    reduced: { restMs: 100, clickToTypeMs: 0, beforeEnterMs: 150, afterActionMs: 300 },
  } as const;
  export interface Pauses { restMs: number; clickToTypeMs: number; beforeEnterMs: number; afterActionMs: number }
  export function pauses(reducedMotion: boolean): Pauses;
  export function travelMs(distancePx: number, reducedMotion: boolean): number;
  /** One delay per code point: the wait before that key. */
  export function typingDelays(text: string, o: { human: boolean; reducedMotion: boolean }, rand?: () => number): number[];
  /** The wait before a field's first key: the longest travel, the rest and the click-to-type pause. */
  export function leadInMs(reducedMotion: boolean): number;
  export interface Point { x: number; y: number }
  export function pointerPath(from: Point, to: Point, steps?: number): Point[];
  export const PUNCT: RegExp; // /[ \t.,;:!?]/ — keys.py uses the same class
  ```
- Produces (`guide-plan.ts`):
  ```ts
  export type GuideWhere = "victim" | "victim-link" | "victim-mail" | "victim-bot" | "attacker-terminal" | "attacker-web";
  export type StageView = "victim" | "attacker";
  export type StageSpot = "victim-field" | "victim-submit" | "address" | "terminal";
  export interface StageMove { spot: StageSpot; gesture: "click" | "type" }
  export function stagePlan(where: GuideWhere, submits?: boolean): StageMove[];
  export function viewFor(where: GuideWhere): StageView;
  export function perspectiveLabel(where: GuideWhere): string;
  ```
  v1's `pointerPlan`, `Spot`, `Move` (with `bubble`) and `typingMs` stay until Task 3, which rewires
  `guide.ts` and deletes them, so every commit typechecks. In the stage the mode switch happens without
  the pointer (Task 3).

- [ ] **Step 1: Write the failing tests** in `test/unit/guide-pace.test.ts`:
  - `"the pace numbers are the design's"`: `assert.deepEqual(PACE, {…})` with exactly the values above.
  - `"pointer travel: 700 ms close by, 1000 ms far away, 0 under reduced motion"`:
    `travelMs(0,false)===700`, `travelMs(600,false)===850`, `travelMs(1200,false)===1000`,
    `travelMs(5000,false)===1000`, `travelMs(600,true)===0`.
    (Formula: `Math.round(700 + 300 * Math.min(1, d / 1200))`.)
  - `"typing: about 9 keys a second, ±30 % per key"`: `typingDelays("abcd", {human:true, reducedMotion:false}, () => 0.5)`
    deepEquals `[111,111,111,111]`; with `() => 0` every delay is `78`; with `() => 1` every delay is `144`.
    (Key: `round(1000/9 * (1 + 0.3 * (2*rand() - 1)))`; rounding is half-up, `Math.floor(x + 0.5)`, so
    Python matches.)
  - `"a space or punctuation makes the next key wait 120 ms longer"`:
    `typingDelays("a b.c", …, () => 0.5)` deepEquals `[111,111,231,111,231]`.
  - `"after 40 characters a long text runs at 25 keys a second"`: for `"a".repeat(100)` and `human:false`,
    indexes 0–39 are `111`, 40–99 are `40` (no jitter, no punctuation pause on fast keys).
  - `"a long text ends within about 10 s"`: for `"a".repeat(4096)`, `human:false`, rand `() => 1`: sum
    `<= 10_000`, every delay `>= 0`, the first 40 unchanged. (Tail delay =
    `min(40, floor((10_000 - headSum) / tailCount))`, at least 0.)
  - `"the copy: payload is typed at the human pace throughout"`: `"a".repeat(100)`, `human:true` → all `111`.
  - `"a human payload longer than 120 s falls back to the long-text rule"`: `"a".repeat(1500)`, `human:true`
    deepEquals the `human:false` result.
  - `"reduced motion: the text appears at once and the pauses are shortened"`: all zeros;
    `pauses(true)` deepEquals `PACE.reduced`; `pauses(false)` deepEquals `{restMs:300, clickToTypeMs:250, beforeEnterMs:400, afterActionMs:600}`;
    `leadInMs(false) === 1550`, `leadInMs(true) === 100`.
  - `"one delay per code point"`: `typingDelays("é😀a", …).length === 3`.
  - `"the pointer travels on a curve"`: `pointerPath({x:0,y:0},{x:1000,y:0},24)` has 25 points, first
    `{0,0}`, last `{1000,0}`, the middle point's `|y|` is `> 0` and `<= 120`; from == to gives all points
    equal. (Quadratic Bézier, control point at the midpoint moved perpendicular by
    `min(120, 0.15 * distance)`, always to the same side.)
- [ ] **Step 2: Add to `test/unit/guide-plan.test.ts`** (v1's tests stay until Task 3 deletes them with v1's code):
  - `"stagePlan: the pointer only goes to the right-hand view"`:
    `victim` → `["click:victim-field","type:victim-field"]`; `victim` with submit → plus `"click:victim-submit"`;
    `victim-link`, `victim-mail`, `attacker-web` → `["click:address","type:address"]`;
    `attacker-terminal` → `["click:terminal","type:terminal"]`; `victim-bot` → `[]`.
  - `"viewFor: only a terminal step uses the attacker view"`: `attacker-terminal` → `"attacker"`, every other
    kind (`attacker-web` included) → `"victim"`.
  - `"a Demo without a terminal step never needs the attacker view"`: for the fixture
    `["victim","victim-link","victim-bot","attacker-web","victim-mail"]`, `every(w => viewFor(w) === "victim")`.
  - `"perspectiveLabel names who acts and where"`: `victim`/`victim-link`/`victim-mail` →
    `"Victim · the browser"`, `attacker-terminal` → `"Attacker · terminal"`, `attacker-web` →
    `"Attacker · web page"`, `victim-bot` → `"Victim · automatic"` (CSS uppercases it; "Erik's" from the
    design is not used because not every lesson's victim is Erik).
- [ ] **Step 3: Run them, expect failures:** `node --test test/unit/guide-pace.test.ts test/unit/guide-plan.test.ts`
  → FAIL (module not found / old plan shapes).
- [ ] **Step 4: Implement** `guide-pace.ts` and the additions to `guide-plan.ts`.
- [ ] **Step 5: Run** `node --test test/unit/guide-pace.test.ts test/unit/guide-plan.test.ts` → PASS;
  `npm run check` → green.
- [ ] **Step 6: Commit** (`git add` the four files only): `Guided stage: the pace module and the stage's pointer plan`.

### Task 2: Terminal type mode (keys.py and `/api/terminal/send`)

**Files:**
- Modify: `attacker/keys.py`, `presenter/src/terminal.ts`, `presenter/src/app.ts:186-200` (route and `Deps`),
  `presenter/src/server.ts:33`, `presenter/client/copy.ts` (`sendFigure` options, `stopTerminalTyping`,
  `sendResultText` for 409)
- Test: `test/unit/keys-type.test.ts` (new, runs `keys.py` in a `python3 -I` child like
  `test/unit/wifi-capture.test.ts`), `test/unit/terminal.test.ts`, `test/unit/presenter-security.test.ts`,
  `test/stack/attacker.test.ts`

**Interfaces:**
- Consumes: `typingDelays`, `PACE`, `PUNCT` from Task 1 (the unit test compares keys.py against them).
- Produces:
  - keys.py body: `{"text": str}` (unchanged, no Enter), `{"text": str, "type": true, "instant"?: bool}`,
    `{"stop": true}`. Answers: `204` typed (and, for type, Enter pressed); `409 {"error":"busy"}` while a
    type run is in progress (any send or type); `409 {"error":"stopped"}` for a type run stopped before
    its Enter; `204` for stop (also when nothing runs); `400` as today for bad text, and for `type`/`instant`
    that are not booleans or a `stop` body with anything else in it.
  - keys.py: `class Typist: def __init__(self, send_keys, press_enter, sleep)`, `run(text: str, instant: bool) -> str`
    (`"done"` or `"stopped"`), `stop() -> None`; `def schedule(text: str, rand) -> list[int]` (the long-text
    rule only: a terminal fence is never a `copy:` payload); constants `HUMAN_MS_NUM = 1000`, `HUMAN_CPS = 9`,
    `JITTER = 0.3`, `PUNCT_PAUSE_MS = 120`, `HUMAN_CHARS = 40`, `FAST_CPS = 25`, `BUDGET_MS = 10000`,
    `BEFORE_ENTER_MS = 400`, `BEFORE_ENTER_INSTANT_MS = 150`, `PUNCT = re.compile(r"[ \t.,;:!?]")`.
    Keys whose delay is under 10 ms join the previous `tmux send-keys -l --` call; Enter is
    `tmux send-keys -t TARGET Enter`. Server becomes `ThreadingHTTPServer` with one module-level lock for
    "a type run is in progress" so stop can arrive while typing.
  - `presenter/src/terminal.ts`: `export class TerminalBusyError extends Error {}`;
    `createKeysClient(url, fetch)` returns
    `{ send(text: string): Promise<void>; type(text: string, o: { instant: boolean }): Promise<void>; stop(): Promise<void> }`
    (type uses a 20 s timeout; a 409 throws `TerminalBusyError` with "the terminal is busy typing" or
    "the typing was stopped").
  - `Deps`: `sendKeys` becomes `keys: ReturnType<typeof createKeysClient>`; update every test double.
  - `createApp` builds `lessonCommands: Set<string>` from the catalog: every `variant.guide` step whose
    `where === "attacker-terminal"`, its `text`.
  - Route: `{text}` → `keys.send`; `{text, type: true, instant?}` → `400 {"error":"only a lesson's own command can be typed and run"}`
    unless `lessonCommands.has(text)`, then `keys.type`; `{stop: true}` → `keys.stop`. `TerminalBusyError` → 409.
  - `copy.ts`: `ActOptions` gains `type?: boolean; instant?: boolean`; `sendFigure` posts
    `{ text, type: true, instant }` when `type`; `export function stopTerminalTyping(): void` posts
    `{ stop: true }` only while a type request of this page is in flight; `sendResultText(409)` →
    `"Not sent: the terminal is busy typing"`.

- [ ] **Step 1: Write the failing unit tests** in `test/unit/keys-type.test.ts` (skip when `python3` is
  missing, as `wifi-capture.test.ts` does); load keys.py with `importlib.util.spec_from_file_location`
  (it does nothing until `main()`):
  - `"keys.py's schedule is guide-pace's long-text rule"`: for `["id", "curl -s http://10.68.0.13:8083/hr/policies?doc=../../etc/passwd", "a".repeat(300), "a".repeat(4096)]`
    and rand `0`, `0.5`, `0.999`, Python's `schedule(text, lambda: r)` equals
    `typingDelays(text, {human:false, reducedMotion:false}, () => r)`.
  - `"type mode types key by key, waits 400 ms, then presses Enter"`: a `Typist` with recording fakes on
    `"ls -la"`: the recorded calls are six `send_keys` of one character each (rand 0.5) then one
    `press_enter`; the sleeps are `schedule(...)` followed by `400`; `run` returns `"done"`.
  - `"keys under 10 ms join one send-keys call, and a 4096-character line ends within 10.4 s"`: on
    `"a"*4096`, `sum(sleeps) <= 10400` and the number of `send_keys` calls is `< 4096`.
  - `"instant types it all in one call, waits 150 ms, then Enter"`.
  - `"stop before Enter: no further key and no Enter"`: the fake `sleep` calls `typist.stop()` on its third
    call; afterwards no `send_keys` and no `press_enter`; `run` returns `"stopped"`.
  - `"type mode keeps the text rules: one line, 1 to 4096, no controls"`: `validate("a\nb")`,
    `validate("")`, `validate("x"*4097)`, `validate("a\x1bb")` are `None`; a handler-level helper
    `parse_body(body) -> (kind, text, instant) | None` returns `None` for `{"text":"x","type":"yes"}`,
    `{"text":"x","instant":1,"type":true}`, `{"stop":true,"text":"x"}`, `{"stop":false}`.
- [ ] **Step 2: Extend `test/unit/presenter-security.test.ts` and `test/unit/terminal.test.ts`:**
  - `"type mode needs the presenter's exact Origin"`: `{text: <a lesson fence>, type: true}` with no Origin
    and with `http://127.0.0.1:8091` → 403; the keys double was not called.
  - `"type mode types only a lesson's own command"`: `{text:"id", type:true}` → 400 with the error above;
    a catalog fence → 204 and the double got `type(text, {instant:false})`.
  - `"type mode keeps the one-line refusal and the 4096 cap"`: `{text:"id\n", type:true}` and 4097
    characters → 400 before the catalog check.
  - `"stop is { stop: true } only"`: `{stop:true}` → 204 (double's `stop` called), `{stop:"yes"}` → 400.
  - `"a busy keys service is a 409"`: double's `type` throws `TerminalBusyError` → 409.
  - In `terminal.test.ts`: `"the keys client posts type and stop bodies"` (bodies `{"text":"id","type":true,"instant":false}`
    and `{"stop":true}`), `"a 409 from keys is TerminalBusyError"`.
- [ ] **Step 3: Run** `node --test test/unit/keys-type.test.ts test/unit/terminal.test.ts test/unit/presenter-security.test.ts`
  → FAIL.
- [ ] **Step 4: Implement** keys.py (`Typist`, `schedule`, `parse_body`, `ThreadingHTTPServer`, the lock;
  never log the text), `terminal.ts`, the route, `server.ts`, `copy.ts`. Update the module docstring of
  keys.py and the comment at the top of `terminal.ts` (type mode presses Enter; send still never does).
- [ ] **Step 5: Run** the same unit tests → PASS; `npm run check` → green; Semgrep → no findings.
- [ ] **Step 6: Stack tests** (stack lock held; `docker compose up -d --build --wait attacker presenter`),
  in `test/stack/attacker.test.ts`, using the catalog's first `attacker-terminal` fence of
  `path-traversal` (`loadCatalog`, as `guide-fields.test.ts` does) as `CMD`:
  - `"type mode types the command one key at a time, then runs it"`: start
    `POST /api/terminal/send {text: CMD, type: true}`; poll the pane every 150 ms; at least once the
    pane's last line ends with a strict, non-empty prefix of `CMD`; the request answers 204 after
    `>= 0.7 * sum(typingDelays(CMD, {human:false, reducedMotion:false}, () => 0))` ms; afterwards the pane
    shows `CMD` once, followed by its output and a fresh prompt.
  - `"a second send while typing is busy (409), and stop prevents the Enter"`: start a type of `CMD`;
    after ~500 ms a plain send → 409; `{stop:true}` → 204; the type request → 409; 1 s later the line
    still holds a prefix of `CMD` and there is no output; then `C-u`.
  - `"type mode through the keys service keeps its rules"`: via the attacker box's `curl` to
    `10.67.0.20:7001/send`: `{"text":"a\nb","type":true}` → 400, 4097 × `a` → 400,
    `{"text":"x","type":"yes"}` → 400.
  - Run: `node --test test/stack/attacker.test.ts` → PASS (no presenter tab open).
- [ ] **Step 7: Commit** (only the files above): `Terminal: a bounded type mode that types a lesson's command and runs it`.

### Task 3: The stage shell

**Files:**
- Modify: `presenter/src/content/guide.ts` (`GuideStep.title`, `GuideStep.why`, `splitNarration`),
  `presenter/src/views/variant.ts` (`guideView` → `stageView`), `presenter/client/guide.ts`,
  `presenter/client/pane-layout.ts`, `presenter/client/main.ts` (Space / Shift+R pass-through),
  `presenter/public/css/app.css` (replace the "guided presentation" section with a "guided stage" section)
- Test: `test/unit/guide-steps.test.ts`, `test/unit/pane-layout.test.ts`,
  `test/browser/guided.spec.ts` (shell tests; the rest of the file is rewritten in Task 7)

**Interfaces:**
- Consumes: `viewFor`, `perspectiveLabel` (Task 1); `guide-state.ts` unchanged.
- Produces:
  - `export function splitNarration(caption: string, prose: string | null, from: GuideStep["captionFrom"]): { title: string; why: string }`
    in `content/guide.ts`. `title` = the caption's first sentence (`shortCaption(…, 120)`); `why` = the
    caption's next one or two sentences, or, when the caption came from front matter, the prose's last
    two sentences (`shortCaption(…, 240)`); `""` when there is nothing more. `GuideStep` gains
    `title: string; why: string` (`caption` stays for the live region).
  - Markup (`stageView(variant)`), escaped text and `data-*` only:
    `<div class="stage" id="guide" data-guide data-stage-view="victim" role="region" aria-labelledby="stage-title" hidden>`
    containing `.stage-card` (`section.stage-narration` with `[data-guide-intro]` (`.stage-kicker`
    "Guided presentation", `h2#stage-title` the lesson title, "N steps. Press → to start.") and
    `ol.guide-steps > li[data-guide-step]` with v1's `data-*` plus `.stage-kicker.guide-perspective`,
    `.guide-section`, `h3.guide-caption` (title), `p.guide-why`, `[data-guide-slot]`, `[data-guide-state]`;
    and the empty `div.stage-view[data-stage-box]`), then `nav.stage-bar[aria-label="Guided presentation"]`
    with `ol.stage-pills > li[data-stage-pill="<mode>"]` for each of the lesson's modes ("1 Vulnerable",
    "2 Naive fix", "3 Fixed"; the current one `aria-current="step"`), `p.stage-count[data-guide-count]`,
    a menu `button[data-stage-menu][aria-expanded][aria-controls="stage-menu"]` ("More") with
    `div#stage-menu[hidden]` holding `button[data-guide-replay]` "Reset and replay to here"
    (`data-keyshortcuts="Shift+R"`) and `button[data-guide-exit]` "Exit", then
    `button[data-guide-back][aria-label="Back"]` and `button[data-guide-next][aria-label="Next"]`
    (round, icon-only arrows from Låda Glass, 44 px). `[data-guide-live]` stays outside.
    Also `div.stage-bot[data-stage-bot][hidden]` inside `.stage-view` (Task 5 fills it).
  - Count text: intro `Step 0 / N`, then `Step n / N`.
  - `pane-layout.ts`: `export function stageLayout(view: "victim" | "attacker" | null): void` — applies
    the layout without `writeLayout`; `null` re-applies `readLayout(store)` and ends stage ownership;
    while owned, `revealAttacker` and `revealVictim` do nothing.
  - `guide.ts`: `open()` sets `<html data-stage>` and `stageLayout(viewFor(first step) ?? "victim")`,
    `closeGuide()` removes it and calls `stageLayout(null)`; `show()` sets `data-stage-view` and
    `stageLayout(view)` for the shown step, fills the count and the pills; the mode switch for a step of
    another section is `setMode(s.mode)` without the pointer, before the step's action. In this task
    `perform` still calls v1's actions (Send without type, Open, Run, `fillVictim` with `ms`), pointer
    hidden; Task 4 and 5 replace them. The figures still move into the slot (their `figcaption` buttons
    are hidden by CSS, so the real buttons are what acts).
  - Keyboard while the stage is open (one listener in `guide.ts`, registered before `main.ts`'s, as v1):
    `→`, `←` (via `guideStep`, unchanged); Space → Next and Shift+R → replay, both only when single-key
    shortcuts are on (read the toggle's `aria-pressed`, or export `singleKeysOn()` from `main.ts`'s
    toggle code into `shortcut-setting.ts`) and never in a field; Esc closes the menu first, else the
    stage (unless `defaultPrevented`, so Reset's confirmation keeps it). A click on the stage backdrop or
    the narration (not on a button, link or a text selection) is Next.
  - The guide opens in projector mode on the Demo step at any width (`html[data-projector]` plus the
    panel), no longer only in `data-lesson-bar="split"`; P (projector off) still closes it. The Reset
    confirmation (`[data-reset-confirm]`) shows as a centred dialog over the stage when not hidden.
  - CSS under `html[data-stage]`: the stage is `position: fixed; inset: 0` with the presenter's dark
    tokens (`data-theme` independent of the operator theme, like Beredskap's canvas); the site header,
    nav, deck, steps nav, trace, panel tools, keys bar and footer are `display:none`; `.victim-panel` is
    `position: fixed` over `[data-stage-box]`, using the same custom properties as the card's grid
    (`--stage-pad`, `--stage-bar-h: 64px`, `--stage-narr-w: 34%`); under `data-layout="attacker"` the
    whole `.pane-victim` is hidden (the victim frame is not a tmux client); `[data-switch]`,
    `.btn-terminal`, `.terminal-hint` and `figure.cmd figcaption` are hidden; the narration's
    `figure.cmd` is a read-only code block.

- [ ] **Step 1: Failing unit tests:**
  - `guide-steps.test.ts` `"narration: the caption's first sentence is the title, the next ones are the why"`:
    `splitNarration("Sign in as Erik. The form sends the name as typed. Nothing is escaped. More.", null, "prose")`
    → `{ title: "Sign in as Erik.", why: "The form sends the name as typed. Nothing is escaped." }`;
    `"a front-matter caption keeps the prose as its why"`: `splitNarration("Steal the cookie", "First. Second. Third.", "front-matter")`
    → `{ title: "Steal the cookie", why: "Second. Third." }`; `"no more text, no why"` → `why === ""`;
    every loaded lesson's steps have `title.length <= 120` and `why.length <= 240`.
  - `pane-layout.test.ts` `"the stage's layout is never remembered"`: with a fake storage holding
    `"both"`, `stageLayout("victim")` then `stageLayout(null)` leaves storage at `"both"` and the
    layout back at `"both"`. Factor the decision into the pure
    `export function layoutFor(stage: "victim" | "attacker" | null, remembered: Layout): Layout` in
    `pane-layout.ts` (`stageLayout` applies it) and test that: `layoutFor("victim","both") === "victim"`,
    `layoutFor("attacker","victim") === "attacker"`, `layoutFor(null,"attacker") === "attacker"`; and that
    `stageLayout` never calls `writeLayout` (spy on a fake storage's `setItem`: zero calls).
- [ ] **Step 2: Failing browser tests** (in `guided.spec.ts`, replacing v1's lifecycle tests; helper
  `openStage(page, path)` = projector init script, goto, click "Guided presentation", expect `#guide` visible):
  - `"the stage covers the window: only the narration, one view and the bar"`: on `/v/path-traversal?step=2`
    at 1280×800, `.site-header`, `[data-deck]`, `.trace`, `.panel-tools`, `.keys-bar` are hidden;
    `.victim-panel`'s box is inside `[data-stage-box]`'s box (±1 px); the only visible buttons in the page
    are `[data-stage-menu]`, `[data-guide-back]`, `[data-guide-next]`; `[data-guide-count]` is `Step 0 / 7`.
  - `"the viewer's layout comes back and is never written"`: set `owasptop10.layout` to `"both"`, open,
    step through step 3 (a terminal step), Esc: `.victim-panel[data-layout="both"]`, localStorage still
    `"both"`, and the terminal frame's `src` is the terminal origin again.
  - `"Esc closes the menu first, then the stage; focus returns to the Guided presentation button"`.
  - `"Space and Shift+R follow the single-key switch; the arrows always step"`: with the switch off, Space
    leaves the count at `Step 0 / 7`, `→` moves it to `Step 1 / 7`.
  - `"a click on the narration is Next; a click on a bar button is not a second Next"`.
  - `"P closes the stage"`.
- [ ] **Step 3: Run** `npm test` (unit FAIL) and, stack lock held, `npx playwright test test/browser/guided.spec.ts -g "stage"` → FAIL.
- [ ] **Step 4: Implement** the markup, CSS, `pane-layout.ts`, `guide.ts` shell and keyboard; delete v1's
  `pointerPlan`, `Spot`, `Move`, `typingMs` and their tests in `guide-plan.test.ts`, and the v1 pointer
  calls in `guide.ts` (the pointer stays hidden until Task 4).
- [ ] **Step 5: Run** `npm run build:client && npm run check`, Semgrep, then the browser tests above → PASS.
- [ ] **Step 6: Commit** (only these files): `Guided stage: the full-window stage, one view at a time, and its bar`.

### Task 4: Typing on the Victim side (fields and the address bar)

**Files:**
- Modify: every `frame.js` copy (the list in `test/unit/attacker-pages.test.ts`), `presenter/client/victim-fill.ts`,
  `presenter/client/guide-pointer.ts`, `presenter/client/guide.ts`, `presenter/client/victim-link.ts`,
  `presenter/client/attacker-page.ts` (button may be `null`), `presenter/public/css/app.css`
- Create: `presenter/client/address-typing.ts`
- Test: `test/unit/frame-fill.test.ts`, `test/unit/victim-fill.test.ts`, `test/unit/address-typing.test.ts` (new),
  `test/browser/guided.spec.ts` (rows), `test/stack/guide-fields.test.ts`

**Interfaces:**
- Consumes: `typingDelays`, `travelMs`, `pauses`, `leadInMs`, `pointerPath`, `PACE`, `stagePlan` (Task 1).
- Produces:
  - `nordvik:fill` gains optional `delays: number[]` (integers; length = code points of `value`;
    `delays[0]` 0–3000, the rest 0–1000; sum ≤ 120 000) and `submitDelay: number` (integer 0–3000, the wait
    after the last key before `requestSubmit`). Out of bounds → `fill-refused` `bad-message`. With
    `delays` the page types one code point per delay and ignores `ms`; without it, `ms` works as today.
    `nordvik:fill-stop` also cancels a pending `submitDelay`.
  - `FillRequest` gains `delays?: number[]; submitDelay?: number`; its answer timeout becomes
    `sum(delays ?? [ms]) + (submitDelay ?? 0) + 3000`.
  - `address-typing.ts`:
    `export function splitAddress(url: string): { origin: string; rest: string } | null` (rest = path +
    query + hash; null for a non-http(s) URL or an empty rest) and
    `export async function typeAddress(o: { origin: string; rest: string; delays: number[]; beforeEnterMs: number; signal: AbortSignal }): Promise<boolean>`
    — sets `[data-victim-address]`'s `textContent` to `origin`, appends one code point per delay, adds
    `is-typing` to `.victim-address` while typing (a CSS caret), waits `beforeEnterMs`, removes the class;
    false when aborted (it then puts back the address it found).
  - `guide-pointer.ts`: `export async function pointTo(rect, gesture: "click" | "type", o: { reducedMotion: boolean; travelMs: number; restMs: number }): Promise<void>`
    — moves along `pointerPath` with `element.animate` (ease-in-out, `travelMs`), rests, and for a click
    plays the ripple (`is-click`, `PACE.rippleMs`); under reduced motion it jumps and shows no ripple.
    Bubbles are removed.
  - `openLinkFigure(fig, button | null, opts)` and `openAttackerFigure(fig, button | null, opts)`: with
    `null`, failures are returned without `flashLabel`.
  - In `guide.ts` `perform`: each step gets an `AbortController` aborted by `closeGuide` (in addition to
    the session token); `human = (i === copyFigureIndex)` (the deck's `data-copy-figure`).
    - `victim`: `pageReady`, then `fillVictim({ field, value, submit, delays: typingDelays(text, {human, reducedMotion}) with delays[0] = leadInMs, submitDelay: travelMs(field→submit) + restMs })`;
      on `nordvik:filling`, `pointTo(fieldRect, "click", …)` with travel from the pointer's place to the
      field; after the last key, `pointTo(submitRect, "click", …)`.
    - `victim-link`, `victim-mail`, `attacker-web`: `url` = `figureLinkUrl(fig)` (link and mail: use
      the URL function the mail task's Open in Victim uses for `victim-mail`; find it with
      `grep -n victim-mail presenter/client/*.ts`), or `figureAttackerUrl(fig)`; `splitAddress(url)`;
      `pointTo(.victim-address, "click")`, `clickToTypeMs`, `typeAddress` (long-text rule), then the
      existing open function (that is the Enter), then `pageReady()` (paces only, as v1).
    - Replay: `reducedMotion = true` pacing for every step it replays.

- [ ] **Step 1: Failing unit tests:**
  - `frame-fill.test.ts`: `"delays type one code point per delay"` (fake timers: after `delays[0]` the
    value is the first code point, after the sum it is the whole value, `filled` answers then);
    `"delays out of bounds are bad-message"` (wrong length, a negative, `delays[0] = 3001`,
    `delays[1] = 1001`, sum 120 001, a non-integer); `"submitDelay waits before requestSubmit, and fill-stop cancels it"`;
    `"without delays, ms works as before"` (keep the existing ms tests green).
  - `test/unit/attacker-pages.test.ts` stays green (copies byte-identical).
  - `victim-fill.test.ts`: `"the answer timeout covers the delays and the submit delay"`.
  - `address-typing.test.ts`: `splitAddress("http://127.0.0.1:8083/v/path-traversal/vulnerable/hr/policies?doc=a")`
    → `{ origin: "http://127.0.0.1:8083", rest: "/v/path-traversal/vulnerable/hr/policies?doc=a" }`;
    `splitAddress("http://127.0.0.1:8091/")` → rest `"/"`; `splitAddress("javascript:alert(1)")` and
    `splitAddress("not a url")` → `null`; `typeAddress` with a minimal DOM double types one code point
    per delay, and on abort restores the old text and returns false.
- [ ] **Step 2: Failing browser rows** in `guided.spec.ts` (`test.describe("stage choreography")`, 1280×800,
  `resetTarget` first, timeouts 120 s):
  - `"a victim step: the pointer clicks the field, the payload appears key by key, then the form submits"`
    (`sqli-auth-bypass`, steps 1–2): during step 1, polling the frame's `[name=<field>]` value every
    100 ms sees at least three distinct strict prefixes of the step's text; the pointer's centre is inside
    the field's box when the first key appears; after step 2 the frame shows `Welcome back, admin`.
  - `"a victim-link step types the path into the address bar, then loads it"` (`path-traversal` step 1):
    `.victim-address.is-typing` appears; `[data-victim-address]` text is seen as a strict prefix of the
    final URL that starts with the target's origin; then it ends with `doc=travel-policy.txt`.
  - `"an attacker-web step types the attacker's page into the address bar"` (`csrf-get`, steps 1–4; step 4
    is its first `attacker-web`): the typed text starts with the collector's origin
    (`ORIGINS.collector`) and the frame loads `/csrf/`.
  - `"a victim-mail step opens the mailbox by typing its address"`: the first lesson in the catalog with
    a `victim-mail` step, walked to it; `test.skip(!lesson, "no lesson has a victim-mail step yet")`.
- [ ] **Step 3: Update `test/stack/guide-fields.test.ts`:** its `fill()` posts
  `delays: Array.from(value, () => 0)` instead of `ms: 0` (the new path, for every victim step of every
  lesson), and for every `victim-link`/`attacker-web` step asserts `splitAddress` of the URL the walk
  opened is not null. Test name unchanged.
- [ ] **Step 4: Run** the unit tests → FAIL, then implement, then `npm run build:client && npm run check`,
  Semgrep, and (stack lock held, `docker compose up -d --build --wait` since `frame.js` changed)
  `npx playwright test test/browser/guided.spec.ts -g "stage choreography"` and
  `node --test test/stack/guide-fields.test.ts` → PASS.
- [ ] **Step 5: Commit** (only these files): `Guided stage: the pointer clicks and the text is typed into the Victim pane and its address bar`.

### Task 5: The terminal, the bot and the slide transition

**Files:**
- Modify: `presenter/client/guide.ts`, `presenter/client/terminal-frame.ts`, `presenter/client/victim-run.ts`
  (export `actionLabel`), `presenter/public/css/app.css`
- Test: `test/browser/guided.spec.ts`

**Interfaces:**
- Consumes: Task 2's `sendFigure(fig, button, { moveFocus: false, type: true, instant })` and
  `stopTerminalTyping()`; Task 3's `stageLayout`, `data-stage-view`, `[data-stage-bot]`; Task 4's `pointTo`.
- Produces:
  - `terminal-frame.ts`: `export function terminalReady(timeoutMs = 5000): Promise<boolean>` — resolves
    true at the terminal frame's next `load` after its `src` was set to the terminal, or at once when it
    is loaded; false after the timeout.
  - `victim-run.ts`: `export function actionLabel(fig: HTMLElement): string` (already exists, now exported).
  - `guide.ts`:
    - `attacker-terminal`: view `attacker`; `await terminalReady()` (fail "Not done: the terminal didn't
      connect." when false); `pointTo(.terminal-frame, "click")`; `clickToTypeMs`; `sendFigure(…, {type: true, instant: reducedMotion || replay})`.
    - `victim-bot`: view `victim`; pointer hidden; `[data-stage-bot]` shows `${actionLabel(fig)}…` with a
      pulsing dot (`role="status"`), hidden again when the run ends; `runFigure(fig, button)`.
    - Every step: after its action, wait `pauses(r).afterActionMs` before it reports `finished`.
    - `closeGuide` also calls `stopTerminalTyping()` and aborts the step's controller.
    - `export async function changeView(to: StageView, reducedMotion: boolean): Promise<void>` — when
      `to` differs from `data-stage-view`: sets `<html data-stage-transition="out">`, waits
      `transitionMs / 2`, calls `stageLayout(to)` and sets `data-stage-view`, sets `"in"`, waits
      `transitionMs / 2`, removes the attribute; same view: does nothing; reduced motion: no attribute,
      no wait. CSS: `out` fades the card and the panel to 0 and moves them 24 px left; `in` comes from
      24 px right (transform/opacity only, as app.css's "motion" section).
    - Back onto a step of the other view calls `changeView` too (no action).

- [ ] **Step 1: Failing browser rows** (same describe as Task 4):
  - `"an attacker-terminal step slides to the terminal, types the command key by key, then runs it"`
    (`path-traversal`, steps 1–3): before step 3 the terminal frame's `src` is `about:blank`; during step
    3 `html[data-stage-transition]` is seen, then `[data-guide][data-stage-view="attacker"]`,
    `.pane-victim` hidden and `.pane-attacker` visible; the tmux pane (`pane()` helper) is seen with a
    strict prefix of the command; after Done the pane shows the command once and its output; no
    `.terminal-frame` iframe ever had `display: none` (record with a `MutationObserver` +
    `getComputedStyle` in `page.evaluate`).
  - `"a step in the same view only updates the narration"`: steps 1→2 of `sqli-auth-bypass`: a
    `MutationObserver` on `<html>` records no `data-stage-transition` change.
  - `"a victim-bot step shows the run's label and no pointer"` (`xss-cookie-theft`, steps 1–2):
    `[data-stage-bot]` is visible with text `VICTIM_ACTIONS[<its action>].label + "…"` (import from
    `packages/trace/src/victim.ts`), `[data-guide-pointer]` is hidden while it runs, the step ends Done.
  - `"the terminal stays disconnected until the first attacker step, and a lesson without one never shows it"`:
    `sqli-auth-bypass` steps 1–2: the terminal `src` stays `about:blank` and `.pane-attacker` is never
    visible; then, for every lesson in the catalog with no `attacker-terminal` step, a full walk with the
    same assertions (`test.skip` with "every lesson has a terminal step today" when there is none; the
    unit test in Task 1 pins the rule meanwhile).
  - `"Esc while the terminal is typing: no further key and no Enter"`: start step 3 of `path-traversal`,
    press Esc once the pane shows a prefix; 2 s later the pane's line is unchanged and has no output.
- [ ] **Step 2: Run** them (stack lock held) → FAIL.
- [ ] **Step 3: Implement**; `npm run build:client && npm run check`; Semgrep.
- [ ] **Step 4: Run** `npx playwright test test/browser/guided.spec.ts -g "stage choreography"` → PASS.
- [ ] **Step 5: Commit** (only these files): `Guided stage: terminal typing, the bot's label and the slide transition`.

### Task 6: Fit, reduced motion and accessibility

**Files:**
- Modify: `presenter/public/css/app.css`, `presenter/client/guide.ts`, `presenter/src/views/variant.ts` (if markup needs it)
- Test: `test/browser/guided.spec.ts`, `test/browser/motion.spec.ts`, `test/browser/a11y-review.spec.ts`

**Interfaces:**
- Consumes: everything above. Produces: no new names.
- Rules: at 900 px and wider the card is narration (34 %) beside the view; below 900 px the narration is
  above the view (at most 40 % of the height, scrolling inside itself) and the panel follows the view box;
  `env(safe-area-inset-*)` on the bar; every bar control and menu item at least 44 × 44 px; the narration
  region is `aria-live="off"` and `[data-guide-live]` (polite) says `Step n of N. <section>. <caption>`
  as v1, then the outcome; the stage's kicker colour and the bar keep 4.5:1 text and 3:1 control contrast
  on the dark tokens; under `prefers-reduced-motion: reduce` no transition attribute, no ripple, pointer
  jumps, typing instant (Task 1's `pauses(true)` and zero delays).

- [ ] **Step 1: Failing browser tests:**
  - For `[w, h]` of `[1280, 800]`, `[1920, 1080]`, `[1024, 768]`, `[820, 1180]`:
    `"stage at ${w}×${h}: narration and view fit, nothing scrolls, controls are 44 px"` — on every guided
    lesson (the `GUIDED` list) and every slide index (as v1's sideways test does, without running
    steps): page `scrollWidth <= clientWidth` and `scrollHeight <= clientHeight`; `.stage-narration`
    has no horizontal overflow; `.victim-panel` inside `[data-stage-box]`; every visible button in
    `.stage-bar` has a box of at least 44 × 44; at 820 the narration's box is above the view's box.
  - `"stage with reduced motion: the pointer jumps, the text appears at once, the action still happens"`
    (`page.emulateMedia({ reducedMotion: "reduce" })`, `sqli-auth-bypass` steps 1–2 and `path-traversal`
    step 3): the field value goes from empty to whole with no prefix in between; no
    `data-stage-transition` is ever set; step 3's command is in the pane and ran.
  - `"stage: focus starts on Next, stays in the stage while it steps, and the live region says each step"`.
  - In `a11y-review.spec.ts`: `"the stage's bar and narration meet the contrast and target rules"` (the
    same contrast helper the file uses for A8, on `.stage-count`, `.stage-kicker`, the round buttons).
  - In `motion.spec.ts`: `"the stage's transition is transform and opacity only, 300 ms"` (computed
    `animation-duration` of the card under `data-stage-transition`).
- [ ] **Step 2: Run** (stack lock held) → FAIL; **Step 3: implement**; **Step 4:** `npm run build:client && npm run check`,
  Semgrep, the three spec files → PASS.
- [ ] **Step 5: Commit** (only these files): `Guided stage: fits projector and tablet sizes, honours reduced motion, accessible bar`.

### Task 7: The rest of guided.spec, the walks, and the docs

**Files:**
- Modify: `test/browser/guided.spec.ts` (v1's walks and replay tests rewritten for the stage),
  `README.md` (Guided presentation how-to, the shortcut table, "What's new" stays for the owner's release,
  the screenshot cell), `docs/screenshots/guided.png` (retaken), `CLAUDE.md` (the guided-presentation
  paragraph in Layout, and `/api/terminal/send`'s type mode in the presenter rules), `CHANGELOG.md`
  (Unreleased), `presenter/src/views/about.ts` (shortcuts list: Space, Shift+R, Esc in the stage), `docs/backlog.md`
  (remove "A guided step cannot press its non-submit buttons" only if this plan resolved it; it does not)
- Test: `test/browser/guided.spec.ts`, the whole browser and stack tiers

**Interfaces:** consumes everything; produces nothing new.

- [ ] **Step 1: Rewrite v1's remaining tests for the stage** (names kept where the behaviour is kept):
  - The four walks (`"guided walk at ${w}×${h}: A01 path-traversal"`, A03 `sqli-auth-bypass`, A07
    `session-fixation`, A10 `ssrf-redirect`) at `[1280, 800]` and `[1920, 1080]`: per step, `Step n / N`,
    the state line `Done`, the same address/frame proofs; a terminal proof is now "the command was typed
    once and ran" (`shown(cmd) === 1` and output after it); the pointer ends inside the step's spot
    (`lastSpot`: field or frame, `.victim-address`, `.terminal-frame`; none for a bot step); geometry: no
    page scroll, the panel inside `[data-stage-box]`, Next in view. Back then Next: no second run
    (`shown(cmd)` stays 1).
  - `"Reset and replay to here: path-traversal replays step 1 and lands on step 2, not run"` and the
    `sqli-auth-bypass` replay, through the menu's button and through Shift+R; the Reset confirmation is
    visible over the stage.
  - Keep (adapted to the stage's selectors) `"a failed Send"`, `"Run while the victim bot is busy (409)"`,
    `"a fill the page refuses"`, `"Exit in the middle of a Send"`, `"Escape in the middle of typing"`,
    `"Exit in the middle of a replay"`, `"a page that never says where it is fails the step"`,
    `"Back undoes nothing"`, `"a hand-picked mode is switched back before a step of another section"`.
  - Drop v1's tests whose subject is gone (the bubble, the pointer on the left-hand buttons, the guide
    card fitting the left column).
- [ ] **Step 2: Run the whole browser tier and the stack tier** (stack lock held, presenter tabs closed,
  fresh `docker compose up -d --build --wait`): `npm run test:browser` and `npm run test:stack` → PASS.
  Record any flaky test and its cause in the report; don't retry silently.
- [ ] **Step 3: Docs.** README "Guided presentation": what the stage shows, Next/Back/Space/arrows/click,
  the menu (Reset and replay, Exit), Esc, that terminal steps are typed **and run**, that the stage never
  changes the remembered pane layout, reduced motion; the shortcut table gains Space and Shift+R (stage
  open, single-key switch); the screenshot cell's caption and alt text describe the stage. Retake
  `docs/screenshots/guided.png` at 1280 px, light theme for the page (the stage is dark by design), with
  `claude-shots` or Playwright, on `sqli-auth-bypass` step 2 done. CLAUDE.md: replace the guided paragraph
  with the stage's modules (`guide-pace.ts`, `address-typing.ts`, `stageLayout`, `changeView`,
  `terminalReady`), the type mode's rules (lesson commands only, Enter, stop, busy 409, the 10 s budget),
  and `nordvik:fill`'s `delays`/`submitDelay`. CHANGELOG Unreleased: one entry "Guided presentation
  stage" (user-visible), one for the terminal type mode.
- [ ] **Step 4: Final checks:** `npm run check`; Semgrep whole repo; `git status` shows no stray files
  (add any new local output to `.gitignore` in this commit).
- [ ] **Step 5: Commit** (only these files): `Guided stage: walks, replay and docs`.
