# Stage polish: typed text in view, pointer off the text, highlights, closing summary: design

Owner requests of 2026-12-07 (verbatim, in order):

1. "in guided mode, somethimes the app is writing in a inputbox and when the text reaches the end of the input, the
   text at the end is not visible, make it so the input box works as expechted and always shows what is entered."
2. "in guided mode, the mouse is somethimes hiding the text entered"
3. "when showing a demo in guided mode, and the display is showing something of intrest or the results, for an
   example like the db version when doing a sqli, please highlight it so the viewer takes a notis"
4. "att the end of the guided presentation, add a new slide that summeries the vulnerability, exploit and fix"

Owner direction: build without stopping to ask; go with the recommendations (told to the owner on 2026-12-07).

## 1. Typed text stays in view

Cause: `frame.js`'s `nordvik:fill` sets `el.value` per character without moving the caret or scrolling, so a value
longer than the field runs past its right edge. Fix in `frame.js` (all five byte-identical copies): after each update
put the caret at the end (`setSelectionRange`) and scroll the field so the end shows (`scrollLeft = scrollWidth` for an
input, `scrollTop = scrollHeight` for a textarea). Focus handling must not steal focus from the presenter page beyond
what the fill already does. Browser test: after a long fill, the field's last character is inside its visible box.

## 2. The pointer never covers typed text

After the pointer's click into a field, before typing starts, the decorative pointer moves to rest just below the
field (clear of the text line, inside the pane), and it never rests over a highlight (3). `client/guide-pointer.ts` /
`guide.ts`. Browser test: while a fill types, the pointer's box does not overlap the field's text box.

## 3. Highlight the result of interest

- New optional lesson key `guide-<n>-highlight: <text>` (one line, at most 120 characters, plain text, matched
  literally and case-sensitively; any other form is a ContentError). It names the text in that step's result the room
  should notice (the DB version after a UNION, "Welcome back, admin", a balance, a token on the Callbacks page).
- **Victim pane:** after the step ends, the stage posts `nordvik:highlight` to the frame (`frame.js`, same sender rules
  as `nordvik:fill`/`nordvik:snapshot`: only from the parent at `data-presenter-origin`; text only, bounded; never
  HTML). `frame.js` finds the first visible text match, wraps it in a `<mark class="nordvik-highlight">` (styled inline
  by `frame.js`, light theme, a short pulse, off under reduced motion), and scrolls it into view. No match: nothing
  happens and the page answers `not-found` (the stage shows nothing unusual). The mark is removed on the next fill,
  snapshot or navigation. Stills keep the mark (the snapshot grammar gains the `mark` element with no attributes).
- **Terminal:** the terminal is a cross-origin frame. After a terminal step the stage reads the read-only screen
  (`GET /api/terminal/screen`, already used for stills), finds the match and shows, for about 6 s, an overlay copy of
  the screen (the existing `ansi.ts` rendering) with the match marked, then fades it out; Back shows it in the still.
- **Tests:** unit tests for parsing and bounds; `frame.js` unit/browser tests for the message (sender rules, bounds,
  no HTML injection, no match); a stack test that walks every lesson's highlight keys against the real page or terminal
  output (like `guide-fields.test.ts`), so a key can't name text that never shows.
- **Content:** write `guide-<n>-highlight` for the payoff steps of every live lesson (A01–A08, A10) — usually one or
  two per lesson.

## 4. Closing summary slide

After the fix slide, one more stage slide: three blocks, **Vulnerability**, **Exploit**, **Fix**, each one or two
sentences, plus the lesson's CWE link text and severity stars. Same dark stage look as the fix slide; at 480 px and
below the blocks stack. The step counter counts it (`Step n / N`, pills `1 Attack · 2 Fix · 3 Recap` or the existing
compact labels), Back from it shows the fix slide, Reset and replay work as for the fix slide. Text from three new
required front-matter keys `summary-vulnerability`, `summary-exploit`, `summary-fix` (each at most 200 characters,
`backticks` as `<code>`; missing, empty or too long is a ContentError), written for every live lesson.

## Constraints

The presenter is not vulnerable (textContent only, no inline script, CSP unchanged except nothing new); `frame.js`
stays byte-identical in its five copies; targets stay light; containment unchanged; R1 unchanged (highlights and
summaries are keys, not fences); no version bump.

## Left to the builder

Exact pulse styling, pointer resting offset, overlay timing, and the wording of every highlight and summary.
