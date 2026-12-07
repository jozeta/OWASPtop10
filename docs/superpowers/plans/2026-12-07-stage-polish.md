# Stage polish implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The guided stage keeps typed text in view, moves its pointer off the text it types, marks the result the room
should notice (in the Victim page and in the terminal), and ends with a summary slide (Vulnerability, Exploit, Fix),
with highlights and summaries written for all 82 live lessons.

**Architecture:**
- **Tasks 1–2, small fixes:** `frame.js` keeps the caret and the scroll at the end of the value it types (five
  byte-identical copies); the pointer steps aside after its click into a field, the address bar or the terminal.
- **Task 3, the summary slide:** three new front-matter keys feed a second closing slide after the fix slide
  (`guide-state.ts` goes from one closing slide to a count).
- **Tasks 4–5, highlights:** a new key `guide-<n>-highlight`. In the Victim pane a new `frame.js` message
  `nordvik:highlight` wraps the first visible match in a `<mark>`; in the terminal the stage reads the read-only
  screen and shows a marked copy over it for about 6 s. Stills keep both.
- **Tasks 6–13, content:** every lesson gets `summary-*` and its payoff highlights, one category per task (A06 and A08
  together); Task 6 adds the stack walk that plays every lesson's attack on the real stage and checks each highlight
  was found; Task 13 makes the summary keys required.
- **Task 14:** docs, SECURITY.md, screenshots, the whole suite.

**Tech Stack:** TypeScript on Node 24 (presenter server, erasable syntax), the presenter's browser modules
(`presenter/client`, built by `tsc`), plain browser JavaScript (`frame.js`), `node:test` (unit, node:vm fakes for
`frame.js`; stack with Playwright Chromium), Playwright test (browser tier).

**Spec:** [the stage polish design](../specs/2026-12-07-stage-polish-design.md), binding. Model plan for shape:
[A04](2026-12-06-a04-insecure-design.md). Read CLAUDE.md's stage paragraphs (Layout → presenter, "Back shows the step
as it was", frame.js's sender rules and bounds, the lesson keys) before Task 1.

**Lessons by category** (`content/`): A01 13, A02 9, A03 16, A04 7, A05 8, A06 4, A07 11, A08 6, A10 8 = **82**.

---

## Global Constraints

Every task's requirements include this section.

- The presenter is not vulnerable: client text only through `textContent` / `createElement`, never `innerHTML`; server
  markup only through the `html` tag; no inline script; the presenter's CSP unchanged (spec: "CSP unchanged except
  nothing new").
- `frame.js` stays byte-identical in its five copies (`targets/shop/src/public/`, `targets/portal/src/public/`,
  `targets/intranet/www/static/`, `mail/src/public/`, `attacker/pages/`); edit the shop's, copy it to the other four
  in the same commit (`test/unit/attacker-pages.test.ts`).
- Every `frame.js` message keeps the sender rules: only `e.source === window.parent` and `e.origin ===
  data-presenter-origin`; every field type-checked and bounded; text only, never HTML.
- Targets stay light only; containment unchanged (no compose, gateway or network edit); R1 (`demo-budget`) untouched:
  highlights and summaries are keys, not fences.
- No version bump (owner numbers releases). No AI attribution anywhere; commits are "Stage polish: …".
- `guide-<n>-highlight`: one line, at most 120 characters, plain text, matched literally and case-sensitively.
- `summary-vulnerability`, `summary-exploit`, `summary-fix`: each at most 200 characters, `backticks` as `<code>`;
  missing, empty or too long is a ContentError (required from Task 13, R3).
- Stack and browser runs only under the stack lock (CLAUDE.md, "The stack lock"), no presenter tab open. Planning and
  unit work need no stack.
- Before each commit: `git status`, stage only the files the task changed.

**Rulings** (the owner said "go with the recommendations"). Format: decision — why — cost if wrong.

- **R1. The fill scrolls without focusing.** After each value update `frame.js` calls `setSelectionRange(len, len)`
  (in a `try`: `email` and `number` inputs throw) and sets `scrollLeft = scrollWidth` (input) or `scrollTop =
  scrollHeight` (textarea); it never calls `focus()`. — A focus inside the frame would take keyboard focus from the
  stage's Next. — If a browser ignores the scroll of an unfocused field, Task 1's browser test fails there; stop and
  report, don't add a focus.
- **R2. The pointer steps aside after every typing click** (victim field, address bar, terminal), not only fields:
  to just below the typed box (`STEP_ASIDE_GAP_PX = 10`), above it when there is no room below, clamped inside the
  pane; for the terminal, the box's bottom-right corner inside it. `leadInMs` gains `rippleMs + stepAsideMs`
  (`PACE.stepAsideMs = 200`) unless reduced, so the move ends before the first key. — The owner saw it cover text;
  the address bar and the prompt are typed text too. — Each typed step starts about 0.5 s later.
- **R3. Summary keys are optional until Task 13, then required.** Task 3 validates them when present and renders the
  summary slide for every lesson that has them; the stage's closing-slide count is `data-closing` (1 or 2). Task 3
  writes the summaries of the ten lessons the browser specs open the stage on (Task 3's list), so no browser test
  changes shape later. Task 13 makes the keys required and the count always 2. — The user ordered mechanics before
  content. — One small branch lives for eight tasks.
- **R4. The summary slide is a layer over the whole card.** `#guide[data-stage-view="summary"]` keeps the card's
  columns and both panes laid out (as on the fix slide: `stageLayout("summary")`, panes inert, panel `visibility:
  hidden`), and `.stage-summary` sits absolutely over the card's inner box: kicker "Recap", the lesson's title, three
  blocks in a row (`h3` Vulnerability / Exploit / Fix, each a paragraph), stacked at 480 px and below, and a footer
  with `severityStars(severity, reason, true)`, the reason, and the CWE link text. — A one-column card would resize
  the terminal (CLAUDE.md: the terminal keeps its size). — None.
- **R5. The CWE text is the Recap's own link text, shown as plain text.** `cweLink(variant)` takes the Recap step's
  first link to `https://cwe.mitre.org/data/definitions/<n>.html` where `CWE-<n>` is `meta.cwe`; none is a
  ContentError (all 82 lessons have one today). Not a link on the slide. — The stage is a slide; the Recap step keeps
  the link. — None.
- **R6. Pills and labels:** `1 Attack`, `2 Fix`, `3 Recap` (`data-stage-pill="summary"` named "Recap"); the compact
  label at 480 px and below is `Recap`; the count is `Step n / (attack steps + 2)`; the intro says "N steps, then the
  fix and a recap."; the live region says "Step N of N. The recap. <title>".
- **R7. Where a highlight may stand.** Only on a step of the stage's attack (`attackSteps`: the Demo's Vulnerable
  part) and not on a `victim-bot` step (it changes nothing in the pane); either is a ContentError. On an
  `attacker-terminal` step at most 60 characters (one terminal line; the narrowest stage terminal is wider). — Keys
  the stage never shows would rot. — A lesson that wants a bot's result marks the next step (Callbacks, Mail).
- **R8. Victim matching is within one text node, first visible one.** `frame.js` walks `document.body`'s
  `childNodes` recursively (no TreeWalker or Range, so the node:vm fake DOM can test it), skipping `script`, `style`,
  `noscript`, `template`, `textarea`, `select`, `option`, `title` and elements with no client rects or
  `visibility: hidden`; it splits the text node into text, `mark`, text with `createTextNode` /
  `createElement("mark")` + `textContent`. — Simple and safe; the walk (Task 6) catches a key that spans markup. —
  A key must avoid text broken by an element (`Welcome back, <strong>admin</strong>`): mark one node's part.
- **R9. The mark's look is set through the CSSOM only** (`mark.style.setProperty`: background `#ffe58a`, color
  inherit, `border-radius: 3px`, `box-shadow: 0 0 0 3px #ffe58a`), and the pulse is `mark.animate` (two scale-free
  box-shadow pulses, 900 ms), skipped under `prefers-reduced-motion: reduce`. — A target's `style-src` may refuse
  a `style` attribute; the CSSOM and WAAPI are not blocked. Light only. — None.
- **R10. The mark scrolls the frame's own window only:** `window.scrollTo({ top: <centre the mark>, behavior:
  "instant" })`, never `scrollIntoView` (from a frame it can scroll the presenter's page). — None.
- **R11. The mark stays through a snapshot** and goes on the next `nordvik:fill`, the next `nordvik:highlight` or a
  navigation. The spec lists "snapshot" among the removals, but the stage takes the step's still right after the
  highlight, so removing it then would erase the mark the moment it shows. The grammar is unchanged: `mark` is already
  in `SNAP_TAGS` and `SNAPSHOT_TAGS`, and the mark's look is inlined like any element's computed style. — Owner may
  disagree with keeping it.
- **R12. The terminal mark is the last occurrence on one screen line** (the output is at the bottom, and the typed
  command may contain the same text). The overlay is its own element `[data-term-highlight]` (class `still-terminal
  term-highlight`, no "As it was" tag, `aria-hidden="true"`), shown `TERM_HIGHLIGHT_MS = 6000`, then faded over
  400 ms (instant under reduced motion); `hideStill()` never touches it. The still of that step keeps the
  highlight and draws it marked. — A separate element survives the `show()` after the step. — None.
- **R13. Stage timing of a highlight:** after `perform` succeeds and before `afterActionMs` and `captureStill`. A
  Victim highlight waits at most `HIGHLIGHT_WAIT_MS = 2000` for an answer; no answer or `not-found` changes nothing
  visible, the step stays done. The step's `li` gets `data-highlight-state="found" | "missing"` (the walk and the
  browser tests read it). On found, the live region's end message adds " Look at: <text>." A found Victim mark under
  the pointer moves the pointer clear of it (R2's geometry).
- **R14. The walk plays the real stage.** `test/stack/guide-highlights.test.ts` opens each lesson with a highlight at
  1280×900, reduced motion, presses the lesson's Reset (and its confirmation) first, opens the stage with G, presses
  → until the recap, and asserts every step `done` and every highlighted step `found`. `HIGHLIGHT_ONLY=<category>`
  narrows it (content tasks), unset runs all. — It is the only check that a key names text that really shows. —
  About an hour for all 82; nightly CI already runs `test:stack`.

## Review Focus

1. **A long payload in a textarea** (an XSS review, a stored-XSS message): the last line stays in view while typing.
   Owner: Task 1's unit test for a textarea (`scrollTop === scrollHeight` after the last key) and the browser test.
2. **Highlight text that looks like markup** (an XSS lesson's result shows `<img src=x onerror=…>` as text): it is
   matched as text, the mark holds it as text, and no element but the one `mark` is created. Owner: Task 4's unit test
   "markup-looking text stays text".
3. **The same text in the typed command and in its output** (a terminal step whose output echoes the payload): the
   output line is marked, not the prompt. Owner: Task 5's `markRuns` test "last occurrence".
4. **A field at the bottom edge of the pane, or the terminal full to its last line**: the pointer rests above the
   field / at the corner, inside the pane, never over the field. Owner: Task 2's `restBeside` tests.
5. **Back, Next or Reset while the terminal overlay shows**: the overlay ends at once and its timer never hides a
   still shown since or re-shows over another step. Owner: Task 5's browser test "Back during the overlay".

---

### Task 1: Typed text stays in view

**Files:**
- Modify: `targets/shop/src/public/frame.js` (the `fill`'s `key` and `tick`), then copy to the four other copies.
- Test: `test/unit/frame-fill.test.ts`, `test/browser/guided.spec.ts`.

**Interfaces:**
- Produces: `frame.js` internal `toEnd(el)`; no message changes.

- [ ] **Step 1: Failing unit tests** in `frame-fill.test.ts` (extend `makeField` with `scrollWidth: 900`,
  `scrollHeight: 400`, `scrollLeft: 0`, `scrollTop: 0` and a recording `setSelectionRange`):
  - "a fill keeps the caret and the scroll at the end": after a 60-character fill into an input,
    `setSelectionRange` was last called with `(60, 60)` and `scrollLeft === 900`;
  - "a textarea scrolls to its last line": `scrollTop === 400`;
  - "an input whose setSelectionRange throws (email) still fills and scrolls": value complete, `scrollLeft === 900`;
  - "a fill never focuses the field": a `focus` spy is never called.
- [ ] **Step 2:** `node --test test/unit/frame-fill.test.ts` → the four FAIL.
- [ ] **Step 3: Implement** `toEnd(el)` in `frame.js` per R1, called after every `el.value = …` in `key` and `tick`;
  copy the file to the four others; extend the header comment by one sentence.
- [ ] **Step 4:** `npm run check` → PASS (byte-identity included).
- [ ] **Step 5: Browser test** in `guided.spec.ts`: "a long fill keeps its last character in view" — on
  `sqli-auth-bypass` Vulnerable, post `nordvik:fill` with 120 `a`s plus `Z` into the field its `guide-1-field` names (as
  `guide-fields.test.ts`'s `fill` does), then in the frame assert the field's `scrollLeft + clientWidth >=
  scrollWidth - 1` and `document.activeElement` in the presenter is unchanged. Under the lock: rebuild `shop`,
  `portal`, `intranet`, `mail`, `attacker` (`--force-recreate`), run the test in Chromium and Firefox → PASS.
- [ ] **Step 6: Commit** "Stage polish: typed text stays in view".

### Task 2: The pointer steps aside

**Files:**
- Modify: `presenter/client/guide-pointer.ts`, `presenter/client/guide-pace.ts`, `presenter/client/guide.ts`
  (the three typing cases in `perform`).
- Test: `test/unit/guide-pace.test.ts`, create `test/unit/guide-pointer.test.ts`, `test/browser/guided.spec.ts`.

**Interfaces:**
- Produces (`guide-pointer.ts`, pure, no DOM at import):
  - `POINTER_PX = 36`, `STEP_ASIDE_GAP_PX = 10`;
  - `restBeside(box: Rect, pane: Rect): Point` — below `box` (tip at `box.x + min(24, box.width/2)`,
    `box.y + box.height + gap`), else above (`box.y - POINTER_PX - gap`), x and y clamped so the pointer's
    `POINTER_PX` square stays inside `pane`;
  - `restInCorner(box: Rect): Point` — `(box.x + box.width - POINTER_PX - 8, box.y + box.height - POINTER_PX - 8)`;
  - `clearOf(at: Point, avoid: Rect, pane: Rect): Point | null` — null when the pointer's square at `at` doesn't
    overlap `avoid`, else `restBeside(avoid, pane)`;
  - `restAt(p: Point, o: { reducedMotion: boolean; travelMs: number }): Promise<void>` — moves without a click.
- Produces (`guide-pace.ts`): `PACE.stepAsideMs = 200`; `leadInMs(false)` = old value + `rippleMs + stepAsideMs`;
  `leadInMs(true)` unchanged.

- [ ] **Step 1: Failing tests.** `guide-pointer.test.ts`: below a field in the middle of the pane; above a field
  whose bottom is within `POINTER_PX + gap` of the pane's bottom; clamped at the pane's right edge; the result's
  square never overlaps the box (sweep of 20 boxes); `clearOf` null when apart, a point clear of `avoid` when on it.
  `guide-pace.test.ts`: `leadInMs(false) === 1000 + 300 + 250 + 300 + 200`, `leadInMs(true) === 100`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Implement.** In `perform`: victim — after `pointTo(at.field, "click")`, `restAt(restBeside(at.field,
  victimPaneRect()))` (the Victim frame's page rect); victim-link / mail / attacker-web — after the bar click,
  `restAt(restBeside(bar, victimPaneRect()))`; terminal — after its click, `restAt(restInCorner(box))`. The submit
  click still travels from wherever the pointer rests.
- [ ] **Step 4:** `npm run check` → PASS.
- [ ] **Step 5: Browser test** "while a fill types, the pointer never covers the field" (`sqli-auth-bypass`, the
  stage's first victim step at normal pace): sample the pointer's box and the field's page box every 100 ms from the
  first typed character to the last; no sample overlaps. Under the lock, after `npm run build:client` and a presenter
  rebuild → PASS. Re-run `guided.spec.ts` whole → PASS (timing shifts by R2).
- [ ] **Step 6: Commit** "Stage polish: the pointer steps aside from typed text".

### Task 3: The closing summary slide

**Files:**
- Modify: `presenter/src/content/parse.ts` (`VariantMeta.summary?`, `SUMMARY_MAX = 200`, key parsing),
  `presenter/src/content/guide.ts` (`cweLink`), `presenter/src/views/variant.ts` (`stageView`: pills, intro, count,
  `data-closing`, the summary layer), `presenter/client/guide-state.ts`, `presenter/client/guide.ts`,
  `presenter/client/pane-layout.ts` (`StageLayout` gains `"summary"`), `presenter/public/css/app.css` (stage
  section), and the ten lessons below.
- Test: `test/unit/content-parse.test.ts`, `test/unit/guide-state.test.ts`, `test/unit/presenter-pages.test.ts`,
  create `test/unit/stage-content.test.ts`, `test/browser/guided.spec.ts` (counts and pills),
  `test/browser/projector-layout.spec.ts` if it counts.

**Interfaces:**
- Produces: `VariantMeta.summary?: { vulnerability: string; exploit: string; fix: string }` (Task 13 makes it
  required); `SUMMARY_MAX = 200`; `cweLink(variant: Variant): { text: string; href: string }` (throws ContentError);
  `initialState(total: number, closing = 0)` with `GuideState.closing: number`, `closingIndex(s)` (first closing
  index or null), `onClosing(s)` (any closing slide), `onSummary(s)` (`index === status.length + 1`); the view's
  `[data-guide-summary]` layer, `data-closing="1|2"` on `#guide`, `data-stage-pill="summary"`.
- Produces (test): `stage-content.test.ts` with `const DONE: string[] = []` (categories whose lessons must carry
  summaries and an attack highlight; each content task adds its own; Task 13 removes the list).

- [ ] **Step 1: Failing unit tests.**
  - parse: the three keys parsed into `meta.summary`; one or two of three present, an empty one, one of 201
    characters, or an unknown `summary-…` key → ContentError naming the key; none present → `summary` undefined.
  - `cweLink`: finds the line-wrapped link of `gift-card-race.md`'s Recap; a Recap without a matching link →
    ContentError; every lesson in `content/` has one (load the catalog).
  - guide-state: with `closing: 2`, Next from the last done step goes to the fix (`closingSeen`), Next again to the
    summary, Next there does nothing; Back from the summary shows the fix; `startReplay` from the summary lands on it;
    `showsStill` true on earlier steps once either closing slide was seen; `closing: 1` behaves as today.
  - pages: a lesson with summaries renders three pills `1 Attack` `2 Fix` `3 Recap`, `Step 0 / <n+2>`,
    `data-closing="2"`, the three blocks with `<code>` for backticks, the severity stars and the CWE text, all
    escaped (a summary holding `<b>` renders as text); a lesson without has two pills and `data-closing="1"`.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Implement** R3–R6: parse; `cweLink`; the state's count; `stageView`'s layer and pills; client
  `shownView()` → `"summary"` on `onSummary`, `show()` toggles `[data-guide-summary]`, `total()` = steps +
  `closing`, `speak()` and the modepos label per R6; `stageLayout("summary")` as `"fix"`; CSS per R4 (dark stage
  tokens, the blocks a three-column grid, one column at `max-width: 480px`, `--fit` not applied).
- [ ] **Step 4: Write the summaries** of `sqli-auth-bypass`, `sqli-sqlmap`, `path-traversal`, `xss-cookie-theft`,
  `idor-invoice-id`, `csrf-get`, `ecb-prefs-cookie`, `brute-force-hydra`, `predictable-reset-token`,
  `csrf-token-unchecked` (the lessons the browser specs open the stage on), following "Writing the keys" below.
- [ ] **Step 5:** `npm run check` → PASS.
- [ ] **Step 6: Browser tests** in `guided.spec.ts`: update the counts (`Step 0 / 4` → `Step 0 / 5` where the
  lesson now has a summary) and the pills; new "the recap slide: three blocks, the stars and the CWE, Back to the
  fix" (at 1280×800: the blocks side by side and inside the card; at 375×800: stacked, no sideways scroll; the
  terminal's size is the same on the attack, the fix and the recap); "Reset and replay from the recap lands on the
  recap". Under the lock → PASS, `projector-layout.spec.ts` and `a11y-review.spec.ts` too.
- [ ] **Step 7: Commit** "Stage polish: the closing recap slide".

### Task 4: Highlights in the Victim pane

**Files:**
- Modify: `presenter/src/content/parse.ts` (`GUIDE_KEY` gains `highlight`, `HIGHLIGHT_MAX = 120`,
  `GuideMeta.highlight`), `presenter/src/content/guide.ts` (`GuideStep.highlight?`, R7 checks),
  `presenter/src/views/variant.ts` (`data-highlight` on the step's `li`), `targets/shop/src/public/frame.js` and its
  four copies, `presenter/client/guide.ts`, `content/A03/sql-injection/union-enumeration.md` (its step 3 highlight,
  the database version, the browser fixture).
- Create: `presenter/client/victim-highlight.ts`, `test/unit/frame-highlight.test.ts`,
  `test/unit/victim-highlight.test.ts`.
- Test: `test/unit/content-parse.test.ts`, `test/unit/guide-steps.test.ts`, `test/browser/guided.spec.ts`.

**Interfaces:**
- Produces (frame.js message): `{ type: "nordvik:highlight", id, text }` → `{ type: "nordvik:highlighted", id,
  rect: {x,y,width,height} }` or `{ type: "nordvik:highlight-refused", id, reason: "bad-message" | "not-found" }`.
  `text`: a string of 1 to 120 characters with no control character, else `bad-message`; an `id` failing `ID` gets no
  answer (as `fill`).
- Produces (client): `highlightVictim(text: string): Promise<{ found: true; rect: Rect } | { found: false }>` (page
  coordinates via `victim-fill.ts`'s `pageRect`; `HIGHLIGHT_WAIT_MS = 2000`), `acceptHighlightReply(data: unknown,
  id: string)` (pure).
- Produces (content): `GuideStep.highlight?: string`; ContentErrors "guide-<n>-highlight: step <n> is not part of the
  stage's attack", "… is a victim-bot step", "… is longer than 120 characters", "… on a terminal step is longer than
  60 characters" (the terminal bound lands here, used in Task 5).

- [ ] **Step 1: Failing unit tests.**
  - parse/guide: a highlight parsed onto its step; on a Naive-section step, on a victim-bot step, 121 characters,
    61 on a terminal step, empty → ContentError with those texts.
  - `frame-highlight.test.ts` (node:vm, the fake DOM extended with `createTextNode`, `insertBefore`, `removeChild`,
    `replaceChild`, `normalize`, `style.setProperty`, `animate`, `matchMedia`, `scrollTo`): wraps the first visible
    match only (a hidden earlier one is skipped; text in `script`, `textarea`, `option` is skipped); the answer carries
    the mark's rect; "markup-looking text stays text": the text `<img src=x onerror=alert(1)>` inside a text node is
    wrapped, the mark's `textContent` is that text and the only element created is one `mark`; no match →
    `not-found` and the DOM unchanged; a second highlight removes the first mark and restores one text node; a
    `nordvik:fill` removes the mark; a `nordvik:snapshot` keeps it and serialises `<mark style=…>`; from another
    origin or another source window → no answer and no change; 121 characters or a control character →
    `bad-message`; reduced motion → no `animate` call; `scrollTo` is the window's, never an element's
    `scrollIntoView`.
  - `victim-highlight.test.ts`: `acceptHighlightReply` takes only its id and the two types, a finite rect, a known
    reason.
  - `presenter-snapshot.test.ts` (existing, unchanged): still PASS (R11: no grammar change).
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Implement** the message in `frame.js` per R8–R11 (the dispatch gains one `else if`; the header
  comment gains the message's rules), copy to the four others; `victim-highlight.ts` modelled on
  `victim-fill.ts`'s request/answer plumbing; in `guide.ts` per R13 for the four Victim-view kinds, with the pointer's
  `clearOf` against the mark's rect; the `li`'s `data-highlight` read in `readSteps`.
- [ ] **Step 4: Write** `guide-3-highlight` on `sqli-union-enumeration` (the version string the UNION shows, taken
  from `test/stack/a03-union-enumeration.test.ts`'s assertion; within one text node of the results table).
- [ ] **Step 5:** `npm run check` → PASS.
- [ ] **Step 6: Browser tests** "a highlight marks the version after the UNION" (the stage on
  `sqli-union-enumeration`: after step 3, the frame has one `mark.nordvik-highlight` with that text, inside the frame's
  viewport, `data-highlight-state="found"`, the presenter page's `scrollY` unchanged; Back to step 3 after step 4:
  the still's frame has the `mark`) and "a highlight that isn't on the page changes nothing" (the test posts `nordvik:highlight` for a
  missing text from the presenter's window: `not-found`, no `mark`). Under the lock,
  rebuild the five frame.js hosts → PASS.
- [ ] **Step 7: Commit** "Stage polish: highlights in the Victim pane".

### Task 5: Highlights in the terminal

**Files:**
- Create: `presenter/client/term-highlight.ts`, `test/unit/term-highlight.test.ts`.
- Modify: `presenter/client/stills.ts` (render through `term-highlight.ts`; the overlay element; stills keep a
  highlight), `presenter/client/guide.ts` (terminal case per R13), `presenter/public/css/app.css`
  (`.term-highlight`, `.stage-term-mark`), `content/A01/forced-browsing/unlinked-pages.md` (one terminal highlight,
  the browser fixture: the ffuf hit the lesson's stack test asserts).
- Test: `test/browser/guided.spec.ts` (the still test's allowed elements gain `MARK.stage-term-mark`).

**Interfaces:**
- Produces (`term-highlight.ts`, pure but for `renderRuns`): `markRuns(runs: AnsiRun[], text: string): { runs:
  Array<AnsiRun & { mark?: true }>; found: boolean }` — the last occurrence that crosses no `\n`, runs split at its
  bounds; `renderRuns(runs): Node[]` — spans with only `ANSI_CLASSES` names and `textContent`, marked pieces inside
  one `<mark class="stage-term-mark">` (moved here from `showStill`).
- Produces (`stills.ts`): `captureStill(index, view, highlight?: string)`; `flashTerminal(text: string, highlight:
  string): boolean` (renders, shows `[data-term-highlight]` for `TERM_HIGHLIGHT_MS`, fades, returns found);
  `hideFlash(): void`.

- [ ] **Step 1: Failing unit tests** (`term-highlight.test.ts`): a match inside one run; across two runs with
  different classes (both pieces marked, classes kept); "last occurrence": the text in the prompt line and in the
  output → the output's marked; a match that would cross a line break → not found; no match → runs unchanged,
  `found: false`; text with `<`/`&` stays text.
- [ ] **Step 2:** `npm test` → FAIL.
- [ ] **Step 3: Implement** per R12–R13: after a terminal step succeeds, fetch `/api/terminal/screen` once,
  `flashTerminal`, set the `li`'s state, then `captureStill(i, "attacker", highlight)`; `show()` calls `hideFlash()`
  whenever the shown index is not the flashing step, on the closing slides, on close and on Reset.
- [ ] **Step 4: Write** the forced-browsing terminal highlight (≤ 60 characters, from its stack test's ffuf
  assertion).
- [ ] **Step 5:** `npm run check` → PASS.
- [ ] **Step 6: Browser tests:** "a terminal highlight shows over the terminal, then fades" (the mark's text, about
  6 s, then hidden; reduced motion: gone without a transition); "Back during the overlay": Back at 2 s shows the
  previous step and no overlay, and after 7 s nothing re-shows; Next back onto the newest step shows live, no overlay;
  "the terminal's still keeps the mark" (Back to it later); update the still test's allowed elements. Under the
  lock → PASS.
- [ ] **Step 7: Commit** "Stage polish: highlights in the terminal".

---

## Writing the keys (Tasks 3 and 6–13)

For each lesson, read its What, Demo and Fix, and its stack test (`test/stack/<cat>-<id>.test.ts`): the stack
test's assertions on the Vulnerable landing are the real text to highlight.

- `summary-vulnerability`: the flaw in the code, naming the construct ("The search pastes `q` straight into the SQL
  string."); `summary-exploit`: what the Vulnerable demo did and got ("A `UNION SELECT` in the search box lists every
  user's password hash in the shop's own results."); `summary-fix`: what Fixed does, from the diff ("A bound
  parameter: the input is only ever a value."). Each one or two sentences, ≤ 200 characters, English, code in
  backticks, no new claims beyond the lesson.
- `guide-<n>-highlight`: one or two per lesson, on the payoff of the Vulnerable part (the data stolen, the account
  taken over, the balance, the token on Callbacks, the shell's output), per R7 and R8: within one text node, visible
  without the user scrolling sideways, and on the terminal ≤ 60 characters, one line, preferably text the command
  line itself doesn't contain. Prefer the most specific text (`8.4.`… a version, "Welcome back, admin", a sum) over a
  word that may appear elsewhere first.
- A terminal highlight must be text this step's command prints: the stage searches only the screen after the step's
  own command line, so text in the command itself or in an earlier command's output is "missing". The screen is read
  as the pane shows it, so a long output line wraps at the terminal's width and a match across the wrap is "missing"
  too: prefer text at the start of a line, or a short line (Task 6: open-redirect's collector log line wrapped).
- A Victim highlight needs a page that loads `frame.js` (F9): raw text, JSON, a script, Apache's `Index of` and plain
  files can't show one. Mark another step's page (the next app page, or the terminal), or leave that step without one.

Each content task, step by step:

- [ ] **Step 1:** add the category to `DONE` in `test/unit/stage-content.test.ts`; `npm test` → FAIL (lessons
  without keys).
- [ ] **Step 2:** write the keys for every lesson of the category.
- [ ] **Step 3:** `npm run check` → PASS (parse bounds, R7, R1 unchanged, lesson-quotes unchanged).
- [ ] **Step 4:** under the lock, `HIGHLIGHT_ONLY=<category> node --test test/stack/guide-highlights.test.ts` →
  PASS; fix any key the walk reports (the walk names the lesson, the step and what the page or screen showed).
- [ ] **Step 5:** commit "Stage polish: <category> recaps and highlights".

### Task 6: The highlight walk, and A01 (13 lessons)

**Files:**
- Create: `test/stack/guide-highlights.test.ts` (R14).
- Modify: the 13 lessons in `content/A01/`, `test/unit/stage-content.test.ts`.

**Interfaces:**
- Consumes: `data-highlight-state` (Tasks 4–5), the stage's controls (`[data-guide-next]`, the Reset button
  `button[data-reset]` and `[data-reset-yes]`), `requireServices`, `ORIGINS` (`test/stack/helpers.ts`).
- Produces: the walk, filtered by `HIGHLIGHT_ONLY`; per lesson its problems as text (`<id> step <n>: <state>;
  Victim shows <url>` or `… terminal's last lines: <3 lines>`), asserted empty; timeout `7_200_000`.

- [ ] **Step 1:** write the walk; with `HIGHLIGHT_ONLY=A03` it checks Task 4's fixture (PASS) and with
  `HIGHLIGHT_ONLY=A01` Task 5's (PASS); a deliberately wrong key (temporary edit) is reported, then reverted.
- [ ] **Steps 2–6:** "Writing the keys" for A01.

### Task 7: A02 (9 lessons)

"Writing the keys" for `content/A02/` (several Demos end on `use-cookie` pages or the Try it console: highlight the
console's table text, not the token field).

### Task 8: A03 (16 lessons)

"Writing the keys" for `content/A03/`, keeping Task 4's union-enumeration highlight. The XSS lessons' proofs are the
`.price` or page text changes, never `alert()`; the blind lessons' payoff is the Callbacks or the terminal's answer.

### Task 9: A04 (7 lessons)

"Writing the keys" for `content/A04/`: the "What each lesson ends on" table of the A04 plan lists every landing's text.

### Task 10: A05 (8 lessons)

"Writing the keys" for `content/A05/`. Pages Apache draws and the bucket's XML have no `frame.js` (CLAUDE.md): a
highlight on such a step is never found, so mark the next step that lands on a target page, or a terminal step.

### Task 11: A06 and A08 (4 + 6 lessons)

"Writing the keys" for `content/A06/` and `content/A08/`; the walk needs the `a06` and `a08` profiles
(`requireServices`).

### Task 12: A07 (11 lessons)

"Writing the keys" for `content/A07/`; hydra's and the spraying lesson's hits are terminal highlights (the `login:`
/ `password:` line part, ≤ 60 characters).

### Task 13: A10 (8 lessons), and the keys become required

"Writing the keys" for `content/A10/`, then:

- [ ] **Step 6: Failing tests:** parse — a lesson missing any `summary-*` key → ContentError
  `missing front matter key "summary-…"`; `stage-content.test.ts` — the `DONE` list is gone and every lesson has the
  summary and at least one attack highlight.
- [ ] **Step 7:** `summary` required in `VariantMeta`; `buildMeta` requires the three keys; `data-closing` is always
  2 and the one-closing branches in `stageView` and `guide.ts` go (`initialState(n, 2)`); the parse tests that built
  lessons without summaries gain them. `npm run check` → PASS.
- [ ] **Step 8:** under the lock, the whole walk (no `HIGHLIGHT_ONLY`) → PASS.
- [ ] **Step 9: Commit** "Stage polish: A10 recaps and highlights; every lesson has a recap".

### Task 14: Docs, screenshots and the whole suite

**Files:**
- `CLAUDE.md`: Layout → presenter (the recap slide and `data-closing`, the pointer's step-aside and
  `PACE.stepAsideMs`, `victim-highlight.ts`, `term-highlight.ts`, the overlay), the `frame.js` paragraph (the third
  message `nordvik:highlight`, its bounds and answers; the fill's caret and scroll), the lesson keys
  (`guide-<n>-highlight` with R7's ContentErrors; the three `summary-*` keys, required), `test/stack/
  guide-highlights.test.ts` and `HIGHLIGHT_ONLY`.
- `README.md`: the guided presentation section (highlights, the recap slide); screenshot grid gains "The recap
  slide" and "A highlighted result" with captions; "What's new" unchanged in version (no bump).
- `CHANGELOG.md` under Unreleased: "Guided stage polish" (typed text stays in view, the pointer steps aside,
  highlights, the recap slide, every lesson's recap).
- `SECURITY.md`:
  - beside the `nordvik:fill` and `nordvik:snapshot` items: **`nordvik:highlight`** — same sender rules, text only
    (1 to 120 characters, no control character), a `mark` made with `createElement` and `textContent`, styled through
    the CSSOM, the frame's own window scrolled, the answer a rect or one fixed reason; it changes only the frame's
    page, and a page script (an XSS payload) can see or forge nothing it could not already;
  - lines 236–238: replace "A plain click in the presenter's Victim frame on a link to any host but the frame's own
    loads nothing: the frame shows the browser's refusal, because the presenter's `frame-src` lists only the lab's
    framed paths" with "A plain click in the presenter's Victim frame on a link to a host or path the presenter's
    `frame-src` does not list loads nothing: the frame shows the browser's refusal. The listed ones (the three targets,
    the portal among them, so the genuine reset link opens; Fjordpost Mail; the collector's `/csrf/`, `/phish/` and
    `/loot/oob/`) load in the frame as any link does".
- `docs/screenshots/`: retake the stage shots (1280 px, light page, the stage itself dark) and add the two new ones.

- [ ] **Step 1:** `npm run check`; Semgrep as CI runs it → no findings.
- [ ] **Step 2:** holding the lock, no presenter tab open: `docker compose --profile a06 --profile a08 up -d --build
  --force-recreate --wait && npm run test:stack && npm run test:browser` → all PASS (note the walk's run time).
- [ ] **Step 3:** present three lessons on the stage at 1280×800, 1920×950 and 375×800 (one Victim-only, one
  terminal, one mail): text in view, pointer clear, highlights seen, the recap readable; screenshots.
- [ ] **Step 4: Commit** "Stage polish: docs and screenshots".

---

## Owner decisions (flagged, not decided)

- **O1. The Victim mark survives the still's snapshot** (R11), against the spec's "removed on the next … snapshot",
  because the still is taken right after the highlight.
- **O2. Terminal highlights are at most 60 characters and on one line** (R7, R12); the spec's 120 applies to the
  Victim pane.
- **O3. No highlight on a victim-bot step or outside the stage's attack** (R7).
- **O4. The pointer also steps aside in the address bar and the terminal**, and every typed step starts about 0.5 s
  later (R2).
- **O5. The recap shows the CWE as text, not a link** (R5), and its pill is named "Recap" (R6).
- **O6. The highlight walk plays every lesson's attack on the real stage, about an hour** (R14), in the nightly
  stack run.
