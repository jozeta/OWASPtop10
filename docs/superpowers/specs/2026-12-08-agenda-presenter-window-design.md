# Talk agenda and presenter window: design

Owner pick of 2026-12-07 from the feature research (PRODUCT_RESEARCH_AND_FEATURE_ROADMAP.md, items 1 and 5): "add
1,4,5,13", with the standing direction "continue with the plans and build, dont stop to ask me questions, just build
everything". This design covers items 1 and 5, which share the presenter-side plumbing.

## Intent

A talk is a sequence of lessons. Today the presenter picks each lesson by hand, remembers which lessons need a Reset
first (the gopher/Redis lesson, the lodash pollution lesson, A04's stateful lessons, A08's mode order), and has no
notes or timer on the laptop while the projector shows the stage. The agenda turns a talk into a planned run; the
presenter window keeps the speaker's notes, the next step and the clock on the laptop screen.

## 1. Talk agenda

- **An agenda is an ordered list of lessons** (and optionally the modes to show), built on an Agenda page in the
  presenter: pick lessons from the catalogue, reorder them, name the talk. It is stored in the browser
  (`localStorage`, per-viewer convenience, can be lost) and can be exported and imported as a small JSON file
  (validated strictly on import: known lesson ids only, bounded length, no other fields).
- **Navigation:** with an agenda active, the lesson page and the stage show "Lesson n of N" and `N` (behind the
  single-key switch, with `data-keyshortcuts`) goes to the next lesson; the stage's closing recap slide gets a "Next
  lesson" button. Shift+N goes back.
- **Automatic Reset:** a lesson may declare `reset-before: true` in its front matter (a new optional key; ContentError
  on any other value). When the agenda moves to such a lesson, the presenter runs its existing Reset for that
  lesson's target before opening it, shows the existing reset progress, and only then opens the lesson. The lessons
  whose prose today says "Reset before presenting again" get the key.
- **Not a new trust boundary:** the agenda only drives the presenter's own existing navigation and Reset; it adds no
  server API beyond what Reset already has (exact `Origin` as today).

## 5. Presenter window

- **A second window on the laptop** (`/presenter-window`, same origin) opened from the stage's More menu or a key.
  It shows: the current lesson and step, the step's caption and `guide-<n>-why`, optional speaker notes, the next
  step's caption, and a talk timer (elapsed and per-lesson) with the agenda's position.
- **Speaker notes** are a new optional lesson key `notes-<n>: <text>` per Demo step (bounded like `guide-<n>-why`,
  plain text with `backticks` as code), plus an optional `notes` paragraph per lesson step (What, Why, Fix, Recap)
  via front matter `notes-what` etc. Shown only in the presenter window, never on the stage.
- **Sync** through `BroadcastChannel` (same origin, no network, no server state). The stage is the source of truth;
  the window can send only "next", "back" and "reset and replay" commands, which the stage handles exactly as its own
  keys. Messages are validated (known types, bounded fields); nothing from the channel is ever inserted as HTML.
- The window is the presenter app (not a target): it follows the presenter's CSP and rules (textContent only).

## Constraints

The presenter is not vulnerable; no third-party requests; no new published port; containment unchanged; responsive
(375 / 768 / 1024 / 1280) and accessible (focus, screen readers, reduced motion); keyboard shortcuts behind the
single-key switch; R1 unchanged (notes are keys, not fences); no version bump; no AI attribution.

## Left to the builder

Agenda page layout, import/export format details, which lessons get `reset-before`, the presenter window's layout and
timer controls, and the notes content (seed a few lessons as examples; notes are optional).
