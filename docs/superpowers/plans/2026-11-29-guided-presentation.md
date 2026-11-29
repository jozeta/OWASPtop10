# Guided presentation implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In projector mode, a lesson's Demo step gets a **Guided presentation** button: a
slide-like walkthrough of the Demo where Next and Back step through the lesson's own Demo fences,
the left column shows a short caption and the step's real command figure, and a virtual pointer on
the page moves to the control the step uses, "clicks" it, and the step's existing action really
happens in the Victim pane, the terminal or the victim bot. A `victim` step really types its
payload into the named field of the page in the Victim pane (a new `nordvik:fill` message the
targets' `frame.js` accepts only from the presenter), so a whole Demo, and its replay, runs
without a manual paste.

**Architecture:**
- **Server (Task 1–2).** `presenter/src/content/guide.ts` turns a parsed lesson's Demo step into
  `GuideStep[]` (one per command fence, in order, with the mode its section is in and a caption) by
  lexing the Demo Markdown with the same `marked` lexer `render.ts` uses, so step *n* is always the
  *n*-th `figure.cmd` the deck renders. `parseVariant` builds it for every lesson at load (bad captions
  are a `ContentError`, so the presenter refuses to start). `variant.ts` renders the guide as plain,
  escaped HTML (hidden) on the Demo step only. No step data in a script; the client reads `data-*`.
- **Client (Task 3–5).** Pure modules (`guide-state.ts`, `guide-plan.ts`) hold the state machine
  and the pointer's path and are unit-tested in Node like `shortcuts.ts`. `guide.ts` wires them to
  the DOM: it moves the step's real `figure.cmd` into the guide card (so the real Send /
  Open in Victim / Run buttons are what acts) and calls the **existing** functions behind those
  buttons, now exported and returning their outcome. The pointer (`guide-pointer.ts`) is a
  decorative, `aria-hidden` overlay animated with CSS transforms.
- **Typing into the Victim pane (Task 4A, 4B).** The one new action, approved by the owner:
  `frame.js` (one file, byte-identical in the shop, the portal, the intranet and the collector's
  attacker pages) accepts `{type:"nordvik:fill", id, field, value, ms, submit?}` only from
  `window.parent` with `event.origin` equal to the page's `data-presenter-origin`, fills only the
  form control named `field`, and answers `nordvik:filling` / `nordvik:filled` /
  `nordvik:fill-refused`. The presenter side (`presenter/client/victim-fill.ts`) posts it to the
  frame's exact current origin and accepts answers only from that frame and origin. Each `victim`
  step names its field in front matter (`guide-<n>-field`, `guide-<n>-submit`); Task 4B names them
  for every lesson.
- **Back (decided by the owner).** Back moves the view and the step text back one step and
  **undoes nothing** on the targets. A step that has run stays marked "Done"; Next onto a done step
  shows it again without running it a second time. **"Reset and replay to here"** uses the existing
  Reset (its own in-page confirmation, the same `POST /api/reset`), then replays steps 1 to *n−1*
  with the pointer and lands on step *n*, not yet run.
- **Layout.** Builds on the projector layout another session is landing (fixed thin top bar,
  `html[data-lesson-bar="split"]`, a fixed right column `.victim-panel`, the scrolling left column
  `[data-lesson-scroll]`; see `test/browser/projector-layout.spec.ts`). The guide replaces the deck
  inside the left column; the right column is untouched.

**Tech Stack:** TypeScript (Node 24, erasable syntax only, explicit `.ts` imports), `marked` (already
a dependency), Express 5 server-rendered views via the `html` tag, browser modules built by
`npm run build:client`, `node:test` unit tests, Playwright (Chromium) browser tests against the stack.

**Spec:** the owner's request as relayed in this session (no separate spec file). The presenter's
rules are in `CLAUDE.md` ("Rules specific to this repo", "Keyboard around the terminal") and the
design spec `docs/superpowers/specs/2026-11-27-owasptop10-design.md` (presenter section).

## Global Constraints

- Steps come **only** from the existing Demo fences, in order, one step per fence. The only new
  lesson data is front matter (captions, and the field a `victim` step types into). Every effect
  but typing goes through an existing control's code path (`setMode`, Send, Open in Victim for
  links and attacker pages, Run); typing is the one new action, `nordvik:fill` (owner's ruling).
- `nordvik:fill` rules (Task 4A): accepted only when `event.source === window.parent` and
  `event.origin === document.documentElement.dataset.presenterOrigin`; the presenter posts with the
  frame's exact current origin as `targetOrigin`, never `"*"`. `field` must match
  `/^[A-Za-z][\w-]{0,40}$/` and is looked up with `document.getElementsByName(field)` (never a
  selector string, never script); only a visible, enabled, not read-only `input` of a text-like type
  (`text`, `search`, `url`, `email`, `tel`, `number`, no type) or a `textarea` is filled (the
  targets' masked passwords are `type="text" class="masked"`, so they qualify). `value` is a string
  of at most 4096 characters. `ms` (typing time) is clamped to 0 to 3000. `submit` is `"default"`
  (the form's first `[type=submit]`) or the `name` of a submit button in the field's own form,
  submitted with `form.requestSubmit(button)` so the form's own validation still applies. No `eval`,
  no `innerHTML`, no `Function`; nothing from the message reaches the page but the field's value.
  Answers carry `id` (echoed, at most 32 `[A-Za-z0-9-]` characters) and, for a refusal, one fixed
  `reason` (`bad-message`, `no-field`, `not-editable`, `too-long`, `no-submit`, `invalid`); the
  presenter shows its own sentence for each reason, never text from the frame.
- The existing `frame.js` behaviour (`nordvik:location` on load and on `nordvik:where`) is unchanged.
- No inline scripts, no `innerHTML`; client text via `textContent`; server markup via the `html` tag.
- State-changing APIs keep the exact `Origin` check: the guide only calls `/api/terminal/send`,
  `/api/victim/run` and `/api/reset` through the existing client functions; no new endpoint.
- The guide never focuses the terminal. After Send it leaves focus on **Next** (not on "Go to the
  terminal"); `terminal-frame.ts`'s self-focus watch is unchanged.
- No new single-key shortcut. ← / → drive the guide while it is open (they already bypass the
  single-key switch), Escape closes it. The About page's shortcut list gains those three lines.
- Accessibility: Next, Back, Exit and "Reset and replay to here" are real buttons with visible focus
  (Låda's focus ring) and 44 px targets; one `aria-live="polite"` region (rendered empty at page
  load) gets "Step 3 of 9. Naive fix. <caption>" via `textContent`; the pointer is `aria-hidden`;
  `prefers-reduced-motion: reduce` turns the pointer's travel and the typing shimmer off (it jumps,
  the action still happens).
- Only in projector mode with the split bar layout on the Demo step (`step=2`); outside that the
  button is not shown, and turning projector mode off (P) or narrowing the window closes the guide
  and puts every figure back where it was.
- Browser tests at 1280×800 and 1920×950: no page scroll, the right column keeps the geometry the
  projector-layout spec asserts, the guide card fits the left column without scrolling.
- Lesson files stay valid for the normal deck: captions live in front matter, which the deck never
  shows.
- Version: user-visible feature, so a CHANGELOG "Unreleased" line; no bump (CLAUDE.md: the owner
  numbers the release).

## Lesson convention (front matter only)

- `guide-<n>-field: <name>` names the form control a `victim` step types into (required for every
  `victim` step once Task 4B is done); `guide-<n>-submit: default` or `guide-<n>-submit: <button
  name>` (optional) submits the form after typing. Either key on a step that is not `victim`, a
  field name outside the pattern above, or a `victim` fence over 4096 characters is a `ContentError`.
- Optional front-matter keys `guide-<n>: <one line of plain text>`, *n* = 1-based guide step
  (= the *n*-th command fence of the Demo step). Example: `guide-2: Anna's password, from the seed data.`
- An *n* larger than the step count, `guide-0`, or an empty value is a `ContentError`
  (`guide-7 names a step the Demo doesn't have (it has 5)`).
- Fallback: the plain text of the last paragraph before the fence and after the previous fence (in
  the same Demo), with a leading section label (`**3. Naive fix.**`) removed. If it is longer than
  240 characters, keep the trailing whole sentences that fit (the ones next to the fence); if no
  sentence fits, cut at 240 on a word boundary and add `…`.
- No paragraph at all (two fences in a row): a default per kind: `victim` "Type this into the
  Victim pane.", `victim-link` "Open this link in the Victim pane.", `attacker-terminal` "Send this
  to the attacker terminal.", `victim-bot` "Have the victim do this.", `attacker-web` "Open the
  attacker's page in the Victim pane."
- **Section and mode:** a paragraph whose first inline token is `strong` with text
  `/^(\d+)\. (.+?)\.?$/` starts a section; its label is the section title shown above the caption.
  The mode is `naive` for a label starting `Naive fix`, `fixed` for one starting `Fixed`,
  `vulnerable` for one starting `Vulnerable`, else the previous section's mode (initially
  `vulnerable`). A mode not in the lesson's `modes` is a `ContentError`. (Every current lesson
  follows this; Task 1's all-lessons test pins it.)

## Review Focus

1. **Figure order drifting from step order** (a fence inside a list, a quote, an indented block):
   the guide would press the wrong button. Expect: guide step *n* is always the *n*-th rendered
   `figure.cmd` of the Demo, for every lesson in `content/`. Pinned in Task 1 (all-lessons test
   against `renderMarkdown`) and Task 2 (`data-figure` equals position).
2. **Back then Next sends a command twice.** Expect: a done step is never re-run by Next; the
   terminal shows the command once. Pinned in Task 3 (state) and Task 6 (tmux pane count).
3. **The presenter changes the mode by hand (1/2/3) mid-guide.** Expect: the next step whose
   section has another mode clicks the switch back first; a victim-link opens under the step's
   mode, never the hand-picked one. Pinned in Task 4 (plan) and Task 6.
4. **An action fails or the service is down** (Send 502, Run 409 "busy", Victim pane not running).
   Expect: the step shows the existing failure text, is not marked done, Next and Back work again,
   and replay stops at that step. Pinned in Task 5 (routed failures in a browser test).
5. **A fill message from anywhere but the presenter, or for the wrong thing** (another origin, a
   sibling frame, a field name with selector syntax, a hidden or read-only input, a value past the
   cap). Expect: frame.js ignores it or answers `fill-refused`, and the page is unchanged. Pinned
   in Task 4A (unit tests with a fake window).
6. **Projector off, a narrow window, or leaving the page mid-step.** Expect: the guide closes,
   every figure is back in its original place and order in the deck, the pointer is hidden, and
   the deck's own buttons still work. Pinned in Task 5.

---

### Task 0: Precondition, the projector layout

**Files:** none.

- [ ] **Step 1: Check the layout has landed**

Run: `grep -c 'data-lesson-scroll' presenter/src/views/variant.ts && npx playwright test test/browser/projector-layout.spec.ts`
Expected: a count ≥ 1 and all projector-layout tests PASS. If not, stop and ask the coordinator:
this plan builds on `html[data-lesson-bar]`, `[data-lesson-scroll]` and the fixed `.victim-panel`.
Take the stack lock (`.superpowers/sdd/guided-presentation/stack.lock`, CLAUDE.md) before any
stack or browser test in this plan, and remove it when done.

### Task 1: Guide steps from a lesson (server, pure)

**Files:**
- Create: `presenter/src/content/guide.ts`
- Modify: `presenter/src/content/parse.ts` (front matter: collect `guide-<n>` keys into `VariantMeta.guide`)
- Test: `test/unit/guide-steps.test.ts`

**Interfaces:**
- Consumes: `Variant`, `demoStep`, `commandTargetOf`, `CommandTarget`, `ContentError` (parse.ts);
  `VICTIM_ACTIONS`, `parseVictimCommand` (packages/trace/src/victim.ts); `Mode`.
- Produces:
  ```ts
  // parse.ts
  interface GuideMeta { caption?: string; field?: string; submit?: string }
  interface VariantMeta { /* … */ guide?: Record<number, GuideMeta> } // only the steps with keys
  interface Variant { meta: VariantMeta; steps: Step[]; guide: GuideStep[] } // parseVariant fills it
  // guide.ts
  export interface GuideStep {
    n: number;               // 1-based
    where: CommandTarget;
    text: string;            // the fence's text, as Step.commands has it
    figure: number;          // 0-based index among the Demo's figure.cmd, = n - 1
    botIndex?: number;       // victim-bot only: its 0-based index among the Demo's victim-bot fences (Run's data-index)
    mode: Mode;
    section: string;         // "Naive fix", "The same attack from the attacker box", "" before any label
    caption: string;         // plain text
    captionFrom: "front-matter" | "prose" | "default";
    field?: string;          // victim only: the form control's name
    submit?: string;         // victim only: "default" or a submit button's name
  }
  export const FIELD_NAME = /^[A-Za-z][\w-]{0,40}$/;
  export const FILL_MAX = 4096;
  export const CAPTION_MAX = 240;
  export function guideSteps(variant: Variant, file: string): GuideStep[]; // throws ContentError
  export function shortCaption(text: string, max?: number): string;
  ```
  `parseVariant` calls `guideSteps` last and sets `variant.guide`, so every caller (the catalog,
  `demoFences` in the stack helpers) gets it and a bad caption fails at load. parse.ts imports
  guide.ts and guide.ts imports parse.ts: a cycle of functions only, used after both modules have
  loaded, which Node ESM allows.

- [ ] **Step 1: Write the failing tests** in `test/unit/guide-steps.test.ts`

```ts
test("one step per Demo fence, in order, with kind, text and figure index", () => {
  const v = parseVariant(fixture(/* Demo: **1. Vulnerable.** para, victim, victim-link; **2. Naive fix.** para, attacker-terminal; **3. Fixed.** victim-bot */), "x.md");
  assert.deepEqual(v.guide.map((s) => [s.n, s.where, s.figure, s.mode, s.section]), [
    [1, "victim", 0, "vulnerable", "Vulnerable"],
    [2, "victim-link", 1, "vulnerable", "Vulnerable"],
    [3, "attacker-terminal", 2, "naive", "Naive fix"],
    [4, "victim-bot", 3, "fixed", "Fixed"],
  ]);
  assert.equal(v.guide[3]!.botIndex, 0);
});
test("a section without a mode name keeps the previous mode", /* "**2. The same attack from the attacker box.**" after Vulnerable → vulnerable */);
test("caption: front matter wins, then the paragraph before the fence without its section label, then the default", () => {
  // guide-2: Erik's invoice. → captionFrom "front-matter"
  // fence 1 after "**1. Vulnerable.** Sign in as Anna. The customer name:" → "Sign in as Anna. The customer name:"
  // two attacker-terminal fences in a row → second caption "Send this to the attacker terminal."
});
test("prose after a fence is not the next fence's caption unless no paragraph sits between", /* para A, fence 1, para B, fence 2 → fence 2 caption is B */);
test("shortCaption keeps the trailing sentences that fit in 240 characters", () => {
  assert.equal(shortCaption("A".repeat(300) + ". Short one. Last one."), "Short one. Last one.");
  assert.ok(shortCaption("word ".repeat(80)).endsWith("…"));
  assert.ok(shortCaption("word ".repeat(80)).length <= CAPTION_MAX);
});
test("guide-<n> past the last step, guide-0 and an empty guide value are ContentErrors", /* /guide-7 names a step the Demo doesn't have \(it has 4\)/ */);
test("guide-<n>-field and -submit attach to victim steps only, with a valid name", () => {
  // guide-1-field: customer, guide-1-submit: default on a victim step → field "customer", submit "default"
  // guide-2-field on a victim-link step → ContentError /guide-2-field: step 2 is a victim-link, not a victim step/
  // guide-1-field: a[href] → ContentError /not a field name/
});
test("a victim fence longer than 4096 characters is a ContentError", /* FILL_MAX */);
test("a section naming a mode the lesson doesn't offer is a ContentError", /* modes: vulnerable, fixed + **2. Naive fix.** */);
test("captions are plain text: Markdown marks and inline code lose their syntax", /* "Open `invoices/4` **now**" → "Open invoices/4 now" */);
test("every lesson in content/: steps match the Demo's commands and the rendered figures", async () => {
  for (const v of (await loadCatalog(CONTENT_DIR, VARS)).flatMap((c) => c.variants)) {
    const demo = demoStep(v);
    assert.deepEqual(v.guide.map((s) => [s.where, s.text]), demo.commands.map((c) => [c.where, c.text]), v.meta.id);
    const figures = [...renderMarkdown(demo.markdown).__html.matchAll(/<figure class="cmd" data-where="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(figures, v.guide.map((s) => s.where), v.meta.id);
    assert.ok(v.guide.every((s) => s.caption.length > 0 && s.caption.length <= CAPTION_MAX), v.meta.id);
  }
});
```

- [ ] **Step 2: Run to see them fail**

Run: `node --test test/unit/guide-steps.test.ts`
Expected: FAIL, `guide.ts` does not exist.

- [ ] **Step 3: Implement `guideSteps` and `shortCaption`**

Lex `demoStep(variant).markdown` with `new Marked({ gfm: true }).lexer(...)` and `walkTokens` in
document order (the same order `render.ts` numbers figures). Track: the current section/mode (from
top-level paragraphs as defined under "Lesson convention"), the last paragraph's plain text since
the previous command fence (reset to `null` at each fence). A paragraph's plain text is its inline
tokens' `text` joined (recursing into `strong`/`em`/`link`, `codespan.text` as is), whitespace
collapsed. In parse.ts's `parseFrontMatter` output, collect keys matching
`/^guide-(\d+)(?:-(field|submit))?$/` into `meta.guide`. Cross-check the result against `demoStep(variant).commands` (same length, `where`
and `text`) and throw `ContentError(file, "the guide's steps don't match the Demo's commands")` if
not, so drift can't ship.

- [ ] **Step 4: Run the tests**

Run: `node --test test/unit/guide-steps.test.ts test/unit/content-parse.test.ts test/unit/content-load.test.ts`
Expected: PASS. If the all-lessons test fails on a real lesson, the lesson's structure is the bug
(a fence the line parser and Markdown see differently): report it, don't loosen the test.

- [ ] **Step 5: Commit**

```bash
git add presenter/src/content/guide.ts presenter/src/content/parse.ts test/unit/guide-steps.test.ts
git commit -m "Guide steps from a lesson's Demo fences, with sections, modes and captions"
```

### Task 2: The guide's markup on the Demo step (server view)

**Files:**
- Modify: `presenter/src/views/variant.ts` (button in the deck head, guide section in `[data-lesson-scroll]`, pointer element)
- Modify: `presenter/src/views/about.ts` (shortcut lines: ← / → step through the guide, Escape closes it)
- Test: `test/unit/presenter-pages.test.ts`

**Interfaces:**
- Consumes: `Variant.guide` (Task 1).
- Produces (the DOM contract Tasks 3–6 rely on):
  - `button.guide-start[data-guide-start]` "Guided presentation" (`aria-controls="guide"`, `aria-expanded="false"`), inside the deck head, Demo step only.
  - `section#guide.guide[data-guide][hidden]` (`aria-labelledby="guide-title"`) in the left column, sibling after `[data-deck]`, containing:
    - `h2#guide-title` "Guided presentation", `p[data-guide-count]` ("Step 0 of N" placeholder), `button[data-guide-exit]` "Exit";
    - `p.guide-intro[data-guide-intro]`: "N steps from this demo. Each Next runs one, through the same buttons the lesson has.";
    - `ol.guide-steps` with one `li[data-guide-step][hidden]` per step: `data-n`, `data-where`, `data-figure`, `data-mode`, `data-bot-index` (victim-bot only), `data-field` and `data-submit` (victim only); inside `p.guide-section` (omitted when empty), `p.guide-caption`, `div[data-guide-slot]`, `p.guide-state[data-guide-state]` (empty);
    - `div.guide-nav`: `button[data-guide-back]` "Back", `button[data-guide-next]` "Next", `button[data-guide-replay]` "Reset and replay to here";
    - `p.lg-sr-only[data-guide-live][aria-live="polite"]` (empty).
  - `div.guide-pointer[data-guide-pointer][aria-hidden="true"][hidden]` with `span.guide-pointer-bubble` (empty), at the end of `.lesson-body`.
  - No guide markup on steps 1, 3, 4, 5, nor when the lesson's Demo has no fences.

- [ ] **Step 1: Write the failing tests** (in `presenter-pages.test.ts`, using its `sqli-auth-bypass` fixture lesson; add `guide-1: <b>bold</b> & co` to the fixture's front matter)

```ts
test("the Demo step carries the guide: one hidden item per fence, in order, with kind, figure and mode", async () => {
  const body = await (await fetch(`${srv.url}/v/sqli-auth-bypass?step=2`)).text();
  const items = [...body.matchAll(/<li data-guide-step data-n="(\d+)" data-where="([^"]+)" data-figure="(\d+)" data-mode="([a-z]+)"/g)].map((m) => m.slice(1));
  assert.deepEqual(items, /* the fixture's fences */);
  assert.match(body, /<button type="button" class="btn guide-start" data-guide-start aria-controls="guide" aria-expanded="false">Guided presentation<\/button>/);
  assert.match(body, /<p class="lg-sr-only" data-guide-live aria-live="polite"><\/p>/);
  assert.match(body, /&lt;b&gt;bold&lt;\/b&gt; &amp; co/); // the caption is escaped text
  assert.doesNotMatch(body, /<script(?! type="module" src=)/); // still no inline script
});
test("other steps carry no guide", /* step=1 and step=3: no data-guide, no data-guide-start */);
```

- [ ] **Step 2: Run to see them fail**

Run: `node --test test/unit/presenter-pages.test.ts`
Expected: FAIL on the new tests.

- [ ] **Step 3: Implement `guideView(variant: Variant): SafeHtml` in `variant.ts`** and render it (and the start button) only when `step === DEMO_STEP && showVictim && variant.guide.length > 0`. Escape everything through `html`. Add the About lines.

- [ ] **Step 4: Run the tests**

Run: `node --test test/unit/presenter-pages.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add presenter/src/views/variant.ts presenter/src/views/about.ts test/unit/presenter-pages.test.ts
git commit -m "Render the guided presentation's steps on the Demo step"
```

### Task 3: Guide state and pointer plan (client, pure)

**Files:**
- Create: `presenter/client/guide-state.ts`, `presenter/client/guide-plan.ts`
- Test: `test/unit/guide-state.test.ts`, `test/unit/guide-plan.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // guide-state.ts — index -1 is the intro card
  export type StepStatus = "todo" | "running" | "done" | "failed";
  export interface GuideState { readonly index: number; readonly status: readonly StepStatus[]; readonly replayTo: number | null }
  export function initialState(total: number): GuideState;            // index -1, all "todo"
  export function next(s: GuideState): { state: GuideState; run: number | null };   // run = index to perform, or null (done step, or busy, or at end)
  export function back(s: GuideState): GuideState;                   // never changes status; no-op while a step runs
  export function finished(s: GuideState, index: number, ok: boolean): GuideState; // "done" | "failed"
  export function cleared(s: GuideState): GuideState;                // after any Reset: every status "todo", index kept
  export function startReplay(s: GuideState): GuideState;            // replayTo = s.index (0-based target), index -1, statuses cleared
  export function replayNext(s: GuideState): { state: GuideState; run: number | null }; // every kind replays, victim steps included
  export const busy: (s: GuideState) => boolean;
  // guide-plan.ts
  export type Spot = "switch" | "send" | "open-link" | "open-attacker" | "run" | "victim-frame" | "victim-field" | "victim-submit" | "address" | "terminal" | "run-status";
  export interface Move { spot: Spot; gesture: "move" | "click" | "type"; bubble?: string }
  export function pointerPlan(where: CommandTarget, needsSwitch: boolean, submits?: boolean): Move[];
  export function typingMs(text: string, reducedMotion: boolean): number; // 0 when reduced; else 25 ms a character, 400 to 2500 ms
  ```

- [ ] **Step 1: Write the failing tests**

```ts
test("Next from the intro runs step 0; Next on a running step does nothing", () => {
  let { state, run } = next(initialState(3)); assert.equal(run, 0); assert.equal(state.index, 0);
  assert.deepEqual(next(state), { state, run: null });  // still "running"
});
test("Back never undoes: Back then Next shows the done step without running it again", () => {
  let s = finished(next(initialState(3)).state, 0, true);
  s = next(s).state; s = finished(s, 1, true);           // at 1, done
  s = back(s); assert.equal(s.index, 0); assert.deepEqual(s.status, ["done", "done", "todo"]);
  const r = next(s); assert.equal(r.run, null); assert.equal(r.state.index, 1);
  assert.equal(next(r.state).run, 2);
});
test("a failed step can be tried again with Next", /* failed → next → run same index */);
test("Back from step 0 returns to the intro; Back at the intro stays", /* -1 */);
test("cleared() after a Reset marks every step todo and keeps the view", /* index kept */);
test("replay runs 0..n-1 without stopping and lands on n, not run", () => {
  // target index 3: replayNext → run 0; finished; → run 1; finished; → run 2; finished; → run null, index 3, replayTo null, status[3] "todo"
});
test("replay stops at a failed step", /* finished(…, false) → replayTo null, index at the failed step */);
test("pointerPlan: each kind's spots and gestures", () => {
  assert.deepEqual(pointerPlan("attacker-terminal", false).map((m) => `${m.gesture}:${m.spot}`), ["click:send", "type:terminal"]);
  assert.deepEqual(pointerPlan("victim-link", true).map((m) => `${m.gesture}:${m.spot}`), ["click:switch", "click:open-link", "move:address"]);
  assert.deepEqual(pointerPlan("victim", false).map((m) => `${m.gesture}:${m.spot}`), ["move:victim-frame", "type:victim-field"]);
  assert.deepEqual(pointerPlan("victim", true, true).map((m) => `${m.gesture}:${m.spot}`), ["click:switch", "move:victim-frame", "type:victim-field", "click:victim-submit"]);
  assert.deepEqual(pointerPlan("victim-bot", false).map((m) => `${m.gesture}:${m.spot}`), ["click:run", "move:run-status"]);
  assert.deepEqual(pointerPlan("attacker-web", false).map((m) => `${m.gesture}:${m.spot}`), ["click:open-attacker", "move:address"]);
});
test("typingMs is 0 with reduced motion and bounded otherwise", /* 0; 400; 2500 */);
```

- [ ] **Step 2: Run to see them fail**

Run: `node --test test/unit/guide-state.test.ts test/unit/guide-plan.test.ts`
Expected: FAIL, modules missing.

- [ ] **Step 3: Implement both modules** (immutable updates; no DOM, no timers).

- [ ] **Step 4: Run the tests**

Run: `node --test test/unit/guide-state.test.ts test/unit/guide-plan.test.ts && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add presenter/client/guide-state.ts presenter/client/guide-plan.ts test/unit/guide-state.test.ts test/unit/guide-plan.test.ts
git commit -m "Guided presentation: step state machine and pointer plan"
```

### Task 4: Existing controls report their outcome

**Files:**
- Modify: `presenter/client/copy.ts`, `presenter/client/victim-link.ts`, `presenter/client/attacker-page.ts`, `presenter/client/victim-run.ts`, `presenter/client/reset.ts`
- Test: existing browser specs stay green (`test/browser/variant.spec.ts`, `a01-access-control.spec.ts`, `a07-authentication.spec.ts`); a unit test for the reset event in `test/unit/presenter-reset.test.ts` is not possible (DOM), so it is covered in Task 6.

**Interfaces:**
- Produces (same behaviour for the click handlers; the guide calls these directly):
  ```ts
  export interface ActOptions { moveFocus?: boolean } // default true; the guide passes false
  // copy.ts
  export function sendFigure(fig: HTMLElement, button: HTMLButtonElement, opts?: ActOptions): Promise<boolean>; // true on 204
  // victim-link.ts
  export function openLinkFigure(fig: HTMLElement, button: HTMLButtonElement, opts?: ActOptions): boolean;
  // attacker-page.ts
  export function openAttackerFigure(fig: HTMLElement, button: HTMLButtonElement, opts?: ActOptions): boolean;
  // victim-run.ts
  export function runFigure(fig: HTMLElement, button: HTMLButtonElement): Promise<boolean>; // true when runResultText starts "Done"
  // reset.ts: after every finished POST, document.dispatchEvent(new CustomEvent("presenter:reset", { detail: { state } }))
  //   state: "done" | "busy" | "error" | "cancelled" (Cancel or Escape on the confirmation)
  ```
  Rename the two `openFigure`s to the names above. With `moveFocus: false`, Send skips
  `focusTerminalButton()` and the Open functions skip focusing `#victim-title`; everything else
  (revealVictim/revealAttacker, flashLabel, announce) is unchanged.

- [ ] **Step 1: Write the failing check**: add to `test/browser/variant.spec.ts` a test "Reset dispatches presenter:reset with its state" that listens with `page.evaluate` for the event, confirms a Reset, and expects `"done"`; and one that presses Cancel and expects `"cancelled"`.

- [ ] **Step 2: Run it to see it fail**

Run: `npm run build:client && npx playwright test test/browser/variant.spec.ts -g "presenter:reset"`
Expected: FAIL (no event).

- [ ] **Step 3: Make the changes above.**

- [ ] **Step 4: Run the checks**

Run: `npm run check && npm run build:client && npx playwright test test/browser/variant.spec.ts test/browser/a01-access-control.spec.ts test/browser/a07-authentication.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add presenter/client/copy.ts presenter/client/victim-link.ts presenter/client/attacker-page.ts presenter/client/victim-run.ts presenter/client/reset.ts test/browser/variant.spec.ts
git commit -m "Copy, Send, Open in Victim, Run and Reset report their outcome"
```

### Task 4A: Typing into the Victim pane, `nordvik:fill`

**Files:**
- Modify: `targets/shop/src/public/frame.js`, then copy it byte for byte to
  `targets/portal/src/public/frame.js`, `targets/intranet/www/static/frame.js` and `attacker/pages/frame.js`
- Create: `presenter/client/victim-fill.ts`
- Modify: `presenter/client/victim-address.ts` (export the frame's current origin)
- Test: `test/unit/frame-fill.test.ts` (frame.js run in `node:vm` with a fake `window` and `document`),
  `test/unit/victim-fill.test.ts` (the presenter's pure parts), `test/unit/attacker-pages.test.ts`
  (extend: all four copies identical); one real fill per target is in Task 5's browser file.

**Interfaces:**
- Produces:
  ```ts
  // victim-address.ts
  export function frameOrigin(): string | null; // origin of the last accepted nordvik:location (target or collector), else null
  // victim-fill.ts
  export type FillReason = "bad-message" | "no-field" | "not-editable" | "too-long" | "no-submit" | "invalid" | "no-answer" | "no-page";
  export interface FillRect { x: number; y: number; width: number; height: number } // in the frame's viewport
  export type FillReply =
    | { type: "nordvik:filling"; id: string; field: FillRect; submit: FillRect | null }
    | { type: "nordvik:filled"; id: string }
    | { type: "nordvik:fill-refused"; id: string; reason: Exclude<FillReason, "no-answer" | "no-page"> };
  export function acceptFillReply(data: unknown, id: string): FillReply | null; // pure: shape, id, finite rects clamped to 0..10000
  export function fillReasonText(reason: FillReason): string; // fixed sentences, e.g. "no-field" → "Not typed: that page has no such field."
  export function fillVictim(o: { field: string; value: string; submit?: string; ms: number; onFilling?: (r: { field: DOMRect; submit: DOMRect | null }) => void }): Promise<{ ok: true } | { ok: false; reason: FillReason }>;
  //   posts to iframe[data-victim].contentWindow with targetOrigin frameOrigin() ("no-page" when null);
  //   accepts replies only with e.source === that contentWindow and e.origin === that origin;
  //   "no-answer" after ms + 3000 ms; onFilling gets the rects in page coordinates (frame rect + field rect, clamped to the frame)
  ```
  frame.js on an accepted message: validate (and refuse `invalid` when `submit` is set and
  `form.checkValidity()` would fail once filled) → `nordvik:filling` with the rects → set the value
  in steps over `ms` (one `input` event per step, `change` at the end; `ms: 0` sets it at once) →
  `nordvik:filled` → if `submit`, `form.requestSubmit(button)`.

- [ ] **Step 1: Write the failing tests**

```ts
// frame-fill.test.ts: frame.js's text runs in a vm context with a fake window whose parent records postMessage calls
test("a fill from the presenter fills the named field, fires input and change, and answers filling then filled", /* value lands; events end with "change"; replies in order with the same id */);
test("a fill from any other origin, or from a source that isn't the parent, is ignored: no answer, no change", /* origin http://127.0.0.1:8091 on a shop page; source a sibling window */);
test("a field name with selector syntax, a missing field, a hidden or read-only input are refused", /* reasons bad-message, no-field, not-editable */);
test("a value over 4096 characters is refused as too-long; ms is clamped to 3000", /* … */);
test("submit: default and a named button use requestSubmit with that button; an unknown name is no-submit; an invalid form is invalid", /* … */);
test("nordvik:location on load and on nordvik:where work as before", /* unchanged behaviour */);
// victim-fill.test.ts
test("acceptFillReply takes only well-formed replies with the expected id", /* wrong id, unknown type, unknown reason, NaN rect → null */);
test("fillReasonText has a fixed sentence for every reason", /* every FillReason → non-empty and constant */);
// attacker-pages.test.ts
test("frame.js is the same file in the shop, the portal, the intranet and the attacker pages", /* four readFileSync equal */);
```

- [ ] **Step 2: Run to see them fail**

Run: `node --test test/unit/frame-fill.test.ts test/unit/victim-fill.test.ts test/unit/attacker-pages.test.ts`
Expected: FAIL (no fill handling, no module).

- [ ] **Step 3: Implement** the frame.js handler (same IIFE, plain ES2020, the `/* global */` header
  as now), copy it to the other three paths, then `victim-fill.ts` and `frameOrigin()`. frame.js is
  safe code in every mode (no `VULNERABLE ON PURPOSE` header, no `nosemgrep`).

- [ ] **Step 4: Run the tests and the scan**

Run: `npm run check && semgrep scan --config p/default --severity ERROR --error --metrics off`
Expected: PASS, no findings.

- [ ] **Step 5: Commit**

```bash
git add targets/shop/src/public/frame.js targets/portal/src/public/frame.js targets/intranet/www/static/frame.js attacker/pages/frame.js presenter/client/victim-fill.ts presenter/client/victim-address.ts test/unit/frame-fill.test.ts test/unit/victim-fill.test.ts test/unit/attacker-pages.test.ts
git commit -m "frame.js types a lesson's payload into a named field when the presenter asks"
```

### Task 4B: Name the field for every `victim` step

**Files:**
- Modify: every lesson under `content/` with a `victim` fence in its Demo (165 fences today): add
  `guide-<n>-field`, and `guide-<n>-submit` where the prose says to press the form's button after
  that value
- Modify: `presenter/src/content/guide.ts` (a `victim` step without a field becomes a `ContentError`)
- Test: `test/unit/guide-steps.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
test("every victim step of every lesson names its field", /* all lessons: every step with where "victim" has field */);
test("every named field exists in that lesson's target as a form control", async () => {
  // the sources under targets/<meta.target>/src (plus attacker/pages for a step in a section that
  // opened an attacker page) contain name="<field>" (or name=\"<field>\"); a submit name other than
  // "default" appears there as a button name too
});
```

- [ ] **Step 2: Run to see them fail**

Run: `node --test test/unit/guide-steps.test.ts`
Expected: FAIL, listing the lessons and steps without a field.

- [ ] **Step 3: Add the keys** lesson by lesson: the field the prose before the fence names ("type
  this as the username" → the login form's user field, `customer` on the shop and the portal),
  submit where the prose says to sign in, search or press the button. Then make a missing field a
  `ContentError` in `guideSteps`.

- [ ] **Step 4: Run the tests**

Run: `npm run check`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add content presenter/src/content/guide.ts test/unit/guide-steps.test.ts
git commit -m "Lessons name the field each victim step types into"
```

### Task 5: The guide on the page (client wiring, pointer, CSS)

**Files:**
- Create: `presenter/client/guide.ts`, `presenter/client/guide-pointer.ts`, `presenter/public/img/pointer.svg` (a plain arrow cursor, self-made)
- Modify: `presenter/client/main.ts` (init; ← / → go to the guide while it is open; Escape closes it; closing on projector off)
- Modify: `presenter/public/css/app.css` (guide card, nav, pointer, bubble, click ripple, typing shimmer, reduced motion)
- Test: `test/browser/guided.spec.ts` (failure and lifecycle cases here; the per-lesson walk is Task 6)

**Interfaces:**
- Consumes: Task 2's DOM contract, Task 3's modules, Task 4's functions, Task 4A's `fillVictim`, `setMode` (switch.ts),
  `announce` (announce.ts), `revealVictim`/`revealAttacker` (pane-layout.ts).
- Produces:
  ```ts
  // guide.ts
  export function initGuide(): void;
  export function guideOpen(): boolean;
  export function guideStep(delta: -1 | 1): boolean; // main.ts's prev/next while open
  export function closeGuide(): void;
  // guide-pointer.ts
  export function showPointer(): void; export function hidePointer(): void;
  export function pointTo(rect: DOMRect, gesture: "move" | "click" | "type", opts: { reducedMotion: boolean; typingMs?: number; bubble?: string }): Promise<void>;
  ```

Behaviour to implement (the decisions):
- **Open:** "Guided presentation" hides `[data-deck]`, shows `#guide` with the intro card, sets
  `aria-expanded="true"`, focuses Next, writes the live region. The button is shown only by CSS
  under `html[data-lesson-bar="split"]`.
- **Showing step i:** hide other `li`, move figure `i` (the deck's `figure.cmd`s, captured once in
  order at open) into its slot, leaving a `<span hidden data-guide-home>` placeholder where it was;
  `p[data-guide-count]` "Step i+1 of N"; live region "Step i+1 of N. <section>. <caption>"
  (textContent); `p[data-guide-state]` "Done" / "Running…" / the failure text.
- **Performing step i** (`run` from `next`): Next and Back get `aria-disabled="true"` (not
  `disabled`, as Send does); for each `Move` of `pointerPlan(where, currentMode !== step.mode, step.submit !== undefined)`:
  `pointTo` the spot's rect (switch → the switch's `a[data-mode=<mode>]`; send/open/run → the
  button in the moved figure; address → `[data-victim-address]`; victim-frame → `.victim-frame`;
  victim-field / victim-submit → the rects `fillVictim`'s `onFilling` reports; terminal →
  `.terminal-frame`; run-status → the figure's `[data-run-status]`), and on a `click` call the
  matching function (`setMode`, `sendFigure(..., { moveFocus: false })`, `openLinkFigure`,
  `openAttackerFigure`, `runFigure`). A victim step calls `fillVictim({ field, value: step text,
  submit, ms: typingMs(text, reducedMotion) })` and shows `fillReasonText` on failure. After a mode
  switch or a submit, wait for the Victim address bar to change (the frame's next
  `nordvik:location`) before the next move, at most 5 s. The `type` gesture over the terminal runs
  while the Send request is in flight. Then `finished(i, ok)`, re-enable, focus Next. The pointer
  stays at its last spot until the next Next.
- **Back:** `back()`, show that step with its status; pointer moves (no click) to the step's first
  control. Nothing is sent.
- **Reset and replay to here:** calls `requestReset()` (the existing confirmation). On
  `presenter:reset` `done`: `startReplay`, then loop `replayNext` performing each step (pointer at
  reduced travel, 250 ms; typing with `ms: 0`); at the end it shows the target step, not run. On `cancelled`/`error`/`busy` nothing replays and the state text says why. Any
  `presenter:reset` `done` while the guide is open (also the panel's own Reset) calls `cleared()`.
- **Close** (Exit, Escape, projector off, `data-lesson-bar` leaving `split` — watch it with a
  `MutationObserver` on `<html>` — or `pagehide`): put every figure back before its placeholder,
  remove placeholders, hide the pointer and `#guide`, show the deck, focus the start button.
- **Keys:** in `main.ts`'s `run()`, `prev`/`next` call `guideStep` when `guideOpen()`; the
  existing `shouldHandleShortcut` rules stay (no new single key). Escape closes the guide unless the
  Reset confirmation is open (Reset's handler runs first and calls `preventDefault`; skip when
  `e.defaultPrevented`).
- **Pointer CSS:** `position: fixed; pointer-events: none; z-index` above the panes;
  `transition: transform 600ms cubic-bezier(.2,.7,.2,1)`; `.is-click` a 300 ms ring;
  `.is-typing` a shimmer on the bubble. Under `prefers-reduced-motion: reduce` no transition,
  no ripple, no shimmer (the global rule already shortens them; add explicit `transition: none` so
  the test can read it). The guide card uses the deck's type scale; long commands wrap
  (`overflow-wrap: anywhere`).

- [ ] **Step 1: Write the failing tests** in `test/browser/guided.spec.ts` (Chromium, 1280×800, projector on via `addInitScript` as in projector-layout.spec.ts, lesson `path-traversal` unless noted)

```ts
test("the button shows only in projector mode on the Demo step", /* off: hidden; step=1: absent; on + step=2: visible */);
test("open, Exit and Escape: the deck comes back with every figure in its place", async ({ page }) => {
  const before = await page.locator("[data-deck] figure.cmd").evaluateAll((fs) => fs.map((f) => f.textContent));
  await page.getByRole("button", { name: "Guided presentation" }).click();
  await expect(page.getByRole("button", { name: "Next" })).toBeFocused();
  await page.getByRole("button", { name: "Next" }).click();   // step 1 runs (a victim-link)
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-deck]")).toBeVisible();
  expect(await page.locator("[data-deck] figure.cmd").evaluateAll((fs) => fs.map((f) => f.textContent))).toEqual(before);
  await expect(page.locator("[data-guide-home]")).toHaveCount(0);
  await expect(page.locator("[data-guide-pointer]")).toBeHidden();
});
test("P closes the guide", /* open, press p → #guide hidden, deck visible, figures home */);
test("a failed Send: the step says why, isn't done, and Next tries again", async ({ page }) => {
  await page.route("**/api/terminal/send", (r) => r.fulfill({ status: 502, body: "{}" }));
  // walk to the attacker-terminal step → [data-guide-state] has /Not sent/, Next enabled; unroute; Next → state "Done"
});
test("Run while the victim bot is busy (409): the step says so and stays not done", /* lesson session-fixation; route /api/victim/run → 409 {error:"busy"} */);
test("a victim step types into each target's real page", /* sqli-auth-bypass (shop), idor-invoice-id (portal), session-fixation (intranet sign-in), open-redirect (the collector's look-alike): the field's value in the frame equals the fence, read with page.frameLocator */);
test("a fill the page refuses shows the presenter's sentence and the step stays not done", /* frame navigated by the test to a page without the field: "Not typed: that page has no such field." */);
test("with reduced motion the pointer jumps and the action still happens", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  // Next → pointer's computed transition-duration is "0s"; the Victim address shows travel-policy.txt
});
test("the live region announces each step, and arrows step while the guide is open", /* text "Step 1 of 7. Vulnerable. First the page as staff use it. Open the travel policy:"; ArrowLeft → intro; the page URL keeps step=2 */);
test("a hand-picked mode is switched back before a step of another section", /* Next (vulnerable link); press 3; Next → the switch's Vulnerable link is aria-current and the address is under /vulnerable/ */);
```

- [ ] **Step 2: Run them to see them fail**

Run: `npm run build:client && npx playwright test test/browser/guided.spec.ts`
Expected: FAIL (no guide client yet).

- [ ] **Step 3: Implement `guide.ts`, `guide-pointer.ts`, the CSS and the `main.ts` wiring.**

- [ ] **Step 4: Run the tests and the checks**

Run: `npm run check && npm run build:client && npx playwright test test/browser/guided.spec.ts test/browser/projector-layout.spec.ts test/browser/a11y-review.spec.ts`
Expected: PASS; `npm run lint` (no-unsanitized) clean.

- [ ] **Step 5: Commit**

```bash
git add presenter/client/guide.ts presenter/client/guide-pointer.ts presenter/client/main.ts presenter/public/css/app.css presenter/public/img/pointer.svg test/browser/guided.spec.ts
git commit -m "Guided presentation: Next and Back through the Demo with a pointer over the real controls"
```

### Task 6: One lesson per category, at both stage sizes

**Files:**
- Modify: `test/browser/guided.spec.ts`
- Modify: `test/unit/icons.test.ts` only if it lists `public/img` files (add `pointer.svg`)

**Interfaces:**
- Consumes: Task 5's page; `compose` and `demoFences` (test/stack/helpers.ts); the tmux pane read as
  `a11y-review.spec.ts` does it (`tmux capture-pane -p -t =attack:`); `presenterApi("/api/reset", …)`.

Cases (a table, one row per lesson; each row lists the steps to walk and what proves each):

| Category | Lesson | Steps walked | Proof per step |
|---|---|---|---|
| A01 | `path-traversal` | 1 victim-link, 2 victim-link, 3 attacker-terminal | address bar ends `doc=travel-policy.txt`; frame shows `root:x:0:0`; pane has the curl line once |
| A03 | `sqli-auth-bypass` | 1 victim (typed and submitted), 2–3 attacker-terminal | the frame lands on "Welcome back, admin", the address ends `/admin`; pane has each curl line once |
| A07 | `session-fixation` | 1 attacker-web, 2–3 victim (typed; the second submits), 4 victim-bot, 5 attacker-terminal | address shows the intranet sign-in after `phish/sso`, then "Signed in as henrik.dahl"; Run status "Done"; pane has the curl line |
| A10 | `ssrf-redirect` | 1–3 victim (sign-in, then the Link field and *Preview link*), 4–5 attacker-terminal | the frame shows `DEMO-ACCESS-KEY-NOT-REAL`; pane has both curl lines |

For each row and each size (1280×800, 1920×950):
- [ ] **Step 1: Write the test** `guided walk at ${w}×${h}: ${lesson}`: reset the lesson's target
  first; open the guide; for each step press Next, then assert:
  - the pointer's centre is inside the rect of the control the plan names (Send/Open/Run button,
    the typed field's rect inside the Victim frame, the address bar / terminal frame / run status),
    polled until the animation ends;
  - the proof in the table;
  - geometry: page `scrollHeight - clientHeight ≤ 0`, `.victim-panel` rect equal to the one before
    opening the guide, `#guide` `scrollHeight ≤ clientHeight` of `[data-lesson-scroll]` (the card
    fits), the Next button in the viewport.
  Then press Back once: the count reads the previous step, the caption changes, and the pane's
  count of the last command is unchanged after a further Next (no second Send).
- [ ] **Step 2: Write the replay tests** (1280×800). `path-traversal`: walk to step 3, Back to step 2,
  "Reset and replay to here", confirm; expect step 1 replayed (address `travel-policy.txt`), the
  view on step 2 with state "" (not run), and the trace cleared by the Reset. `sqli-auth-bypass`:
  walk to step 2, "Reset and replay to here", confirm; expect step 1 typed and submitted again with
  no input from the test (the frame on "Welcome back, admin") and the view on step 2, not run.
- [ ] **Step 3: Run them**

Run: `docker compose up -d --build --wait && npm run build:client && npx playwright test test/browser/guided.spec.ts`
Expected: PASS, 8 walks + 2 replays + Task 5's tests.

- [ ] **Step 4: Run the whole browser tier and the stack tier once** (stack lock held)

Run: `npm run check && npm run test:stack && npm run test:browser`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add test/browser/guided.spec.ts
git commit -m "Browser tests: guided walks through A01, A03, A07 and A10 at both stage sizes"
```

### Task 7: Docs

**Files:**
- Modify: `README.md` (how-to "Guided presentation", the lesson convention (captions, fields), a screenshot cell in the grid: `docs/screenshots/guided.png`, 1280 px, light), `CHANGELOG.md` ("Unreleased": Added), `CLAUDE.md` (Layout: `guide.ts` files; the `guide-<n>`, `guide-<n>-field` and `guide-<n>-submit` front-matter keys; `nordvik:fill` in frame.js, its origin rules, and that the four copies stay identical; "Back undoes nothing; replay uses Reset"), `SECURITY.md` (frame.js accepts one message that changes a page: from the presenter's exact origin only, into a named field only)

- [ ] **Step 1:** Write the docs; take the screenshot from the running stack (`claude-shots` or Playwright).
- [ ] **Step 2:** Run `npm run check` (README/CHANGELOG are not tested; check links by eye). Expected: PASS.
- [ ] **Step 3:** `/code-review high` on the branch, act on findings, rerun `npm run check`; then the
  `responsive-reviewer` agent and `design:accessibility-review` on the guided page (CLAUDE.md, UI work).
- [ ] **Step 4: Commit**

```bash
git add README.md CHANGELOG.md CLAUDE.md docs/screenshots/guided.png
git commit -m "Document the guided presentation"
```

---

## Decided, and the limits that remain

- **Typing into the Victim pane** (owner's ruling): `nordvik:fill` in frame.js (Task 4A), and every
  `victim` step names its field (Task 4B), so replay needs no manual paste.
- "Reset and replay" resets the lesson's **target** only (as Reset does): files the attacker box
  wrote (cookie jars in `~`) and the collector's log stay. Replay re-sends the terminal commands,
  which is what a replay means; say so in the README.
