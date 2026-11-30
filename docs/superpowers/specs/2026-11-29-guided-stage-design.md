# Guided presentation v2: the stage

Owner request, 2026-11-29: the guided presentation should look like a simplified, animated
PowerPoint, in the style of Beredskap's stage (presentation) mode. Keyword: simple and easy to
understand.

## What the owner asked for

- **Left: only what and why.** The left side says what is about to happen and why, then shows the
  command. Copy, Send, Open and Run buttons, and every other control, are hidden. The pointer never
  goes to the left.
- **Right: what happens.** The pointer is seen clicking, and text is typed one character at a time,
  as if someone were writing it.
- **One perspective at a time.** When the victim acts, only the victim's view is shown, with the text
  and the command. The "slide" then changes to the attacker's view. A lesson whose attack happens
  entirely in the web app never shows the attacker view at all.
- **Inspiration.** Beredskap's stage (`~/Desktop/code/Beredskap`, `css/stage.css`,
  `docs/screenshots/stage*.png`):
  - a dark, full-window stage with one centred card;
  - large clean type, and a small caps label in an accent colour;
  - a thin bottom bar with round numbered pills and an `n / N` counter;
  - nothing else on screen.

The "dim the other side" idea from the first message is replaced by showing only the active side,
which the second message asks for.

## Design

**Stage.** Guided presentation opens a full-window stage over the lesson page. It uses the presenter's
dark tokens and Låda Glass, with no new third-party assets. The rest of the presenter UI (nav, steps,
trace strip, controls) is hidden while the stage is open. Esc closes it.

**One slide per guide step.** `Variant.guide` already holds one step per Demo fence. Each slide is a card
with two parts:

- **Narration panel (left, about a third).**
  - A caps label naming the perspective: `VICTIM · ERIK'S BROWSER`, `ATTACKER · TERMINAL`,
    `ATTACKER · WEB PAGE`, or `VICTIM · AUTOMATIC` for a bot run.
  - A short title: the step's caption, `guide-<n>`, or the paragraph before the fence.
  - One or two sentences of why.
  - The command or text as a read-only code block.
- **Action view (right, about two thirds).** Only one is shown: the Victim pane (a white browser
  window with its address bar) or the attacker terminal. The other is not displayed.
  - Showing only one must not shrink the shared tmux window: use the existing "Victim only" layout
    mechanism (`pane-layout.ts`), not `display:none` on a live terminal frame.

**Perspective changes are slide transitions.** When the next step uses the other view, the card
cross-fades and slides in about 300 ms. A step in the same view only updates the narration and
continues the action. Under reduced motion it is an instant swap.

**Lessons without attacker steps never show the terminal.** A lesson whose Demo has no
`attacker-terminal` fence runs every slide in the Victim view. `attacker-web` pages open in the Victim
pane anyway.

**The action, per fence kind:**
- **`victim`:** the pointer moves to the named field, clicks, and the text is typed one character at a
  time. Then it clicks the submit button when `guide-<n>-submit` says so. This already exists, via
  `nordvik:fill` and `victim-fill.ts`.
- **`victim-link` and `attacker-web`:** the pointer clicks the Victim pane's address bar, types the
  path one character at a time, and presses Enter, which loads the page as Open in Victim does today.
  The address bar becomes a typing surface in guided mode only; it stays display-only otherwise.
- **`attacker-terminal`:** the pointer clicks into the terminal and the command appears one character
  at a time, then Enter. This needs a bounded "type" mode on the attacker's key service (`keys.py`),
  on the same internal endpoint, with the same origin check, the same one-line limit and the same
  4096-character cap:
  - the server sends the characters with a small delay;
  - the client shows nothing of its own;
  - `POST /api/terminal/send` gains `{ "type": true }`.
- **`victim-bot`:** there is nothing to click. The Victim view shows a calm status label ("Erik signs in
  from the hotel Wi-Fi…") with a progress dot until the run ends. The pointer is hidden.

**Bottom bar.**
- Left: three pills for the section (1 Vulnerable, 2 Naive, 3 Fixed), the current one filled.
- Right: `step n / N`.
- Next and Back: arrow keys, Space and click on the stage; plus two quiet round buttons at the far
  right of the bar, the only controls on screen.
- "Reset and replay to here" stays, as a keyboard shortcut and in a small menu on the bar.

**Kept from v1.** Back undoes nothing. "Reset and replay to here" uses the existing Reset. `nordvik:fill`
is the only message that changes a target page. The guide state machine (`guide-state.ts`) and pointer
plan (`guide-plan.ts`) are reused.

## Constraints

- **The presenter stays non-vulnerable.** Use `textContent` only, add no inline scripts, and send no
  third-party requests. State-changing APIs still require the exact `Origin`.
- **Containment is unchanged.** The terminal type mode is the existing endpoint with one boolean.
- **Layout.**
  - Projector sizes: 1280×800, 1920×1080 and 1024×768.
  - Below 900 px the stage stacks the narration above the view.
  - Touch targets are at least 44 px.
  - Reduced motion is honoured.
- **Tests.**
  - `guided.spec.ts` and `guide-fields` are updated.
  - A browser row checks each fence kind's choreography, and that a lesson with no terminal steps
    never shows the terminal.
  - A unit test covers keys.py's type mode: its bounds, and that it refuses line breaks.

## Pace: a real person at the keyboard (owner, 2026-11-29)

The typing and the pointer must feel like a human using the app, slowly enough that the audience follows
what is happening.

- **Pointer.**
  - It moves in an eased curve, not a straight line, taking about 700–1000 ms depending on distance.
  - It rests about 300 ms on the target before the click.
  - The click shows a small ripple, then about 250 ms pass before typing starts.
- **Typing.**
  - About 8–10 characters a second, with a small random variation per key (±30 %).
  - A slightly longer pause after a space or punctuation (about +120 ms), and before Enter (about 400 ms).
  - Typing is not instant, and runs the same in Victim fields, the address bar and the terminal.
- **Long text.**
  - The first 40 characters are typed at the human pace, so the room sees it being written. The rest
    speeds up to about 25 characters a second, so a long command still ends in about 10 s.
  - A payload the lesson calls out (the Demo's `copy:` fence) is typed entirely at the human pace.
- **After the action.** A short pause (about 600 ms) before the next slide transition, so the result
  is seen.
- **Reduced motion.** The pointer jumps and the text appears at once. The pauses stay, shortened.
- **One place.** The pace lives in one module (`guide-pace.ts`), and its numbers are unit-tested, so
  tuning is one edit.

## Left to the builder

The exact type sizes, spacing and colours, within the presenter's tokens and the Beredskap feel, and
the wording of the bot-run labels.

## Back shows the step as it was (owner, 2026-11-29)

Back moves to the previous slide **and shows the view as it looked when that step ended**, as a still picture. Nothing
re-runs and nothing is undone; Next on the newest done step returns to the live view. A small "As it was" tag sits
on the still view so the room knows it is a picture, not the live page.

- **Terminal:** at the end of every terminal step the presenter asks the key service for the pane's text (a read-only
  `tmux capture-pane -p -e`, bounded size, on the existing internal endpoint and origin rules). The still view is that
  text drawn in the terminal's look (colours from the ANSI codes, via a small parser that only produces text nodes).
- **Victim pane:** at the end of every victim step, frame.js answers a new `nordvik:snapshot` request (only from the
  parent at the page's presenter origin, like `nordvik:fill`) with the page's serialised DOM plus its computed styles
  inlined, scripts, event handlers and forms' values removed, capped in size. The presenter stores it and serves it
  from its own origin at `/api/snapshot/<id>` with `Content-Security-Policy: sandbox; default-src 'none';
  style-src 'unsafe-inline'; img-src data:` (an opaque origin with no scripts), shown in an iframe with
  `sandbox=""`. The presenter never inserts that HTML into its own page.
- Snapshots live in memory for the session (a step's newest one wins), are cleared by Reset, and are never logged.
- If a snapshot is missing (an older step, a refused request), Back shows the live view as today, with no tag.
- **Ruling (owner, after the stage review):** "as it was" includes form fields. A text field and a textarea keep
  what was typed (escaped, within the grammar); a masked field (`type=password`, `.masked`, CSS text security) shows
  one bullet per character, never its value; a hidden or other input keeps no value. Stills are kept per page load
  (two tabs don't clobber each other) and are forgotten on any Reset, whatever its outcome; an id the presenter no
  longer has shows a sandboxed "no longer available" page.
- **A terminal step ends when its command has ended**, not at Enter: the keys service answers a type request once
  the pane's foreground command is the shell again (at most 90 s, then "still running", and the step fails with
  that), so the still holds the output and a replay never types into a running program. Each type run carries a
  run id that its stop names, so an Esc that arrives first still stops it.

## One attack, then the fix (owner, 2026-11-30)

The guided presentation no longer walks Vulnerable, then Naive fix, then Fixed. It shows **the attack from start to
end, in order** (the Demo's Vulnerable section, every step, victim and attacker views as the attack needs them), and
then **one closing slide: the fix**, in text and code.

- **The fix slide.** Left: the lesson's `## Fix` text (its lead and bullets, inline code kept, in the narration's
  type). Right, in place of the live view: the real diff `vulnerable.* → fixed.*` that the Fix step already renders
  (same source, same escaping), large and readable, scrolling inside its box if long; its file name above it. No
  pointer, no typing. Perspective label `THE FIX`.
- **Bar.** The three section pills become two: `1 Attack` and `2 Fix`; `Step n / N` counts the attack's steps plus
  the fix slide. The ≤480 px mode text becomes `Attack · n/N` or `Fix`.
- **Naive and Fixed** stay in the ordinary lesson page (keys 1/2/3, the Demo's sections); the stage does not run them.
  Reset and replay, Back stills, G, Esc, the pace and the why text work as before, over the attack steps.
- The `guide-<n>-*` keys keep counting every Demo fence, so lesson files do not change; the stage just uses the
  Vulnerable section's steps.
