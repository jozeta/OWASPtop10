# Breach chains Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Present existing lessons as one breach story: chain content with honest, tested handoffs, a Chains page
that starts a chain as a talk, chapter and breach slides on the stage, and chapter notes in the presenter window.

**Architecture:** Chains are content (`content/chains/<id>.md`) parsed at start into `Chain` objects; the server renders
the Chains pages and, on lesson pages, a hidden chain index the client reads; a chain started as a talk is the active
agenda plus a separate chain marker; the stage gains two slide kinds (`chapter` before a chain lesson's intro,
`breach` after the last chapter's recap); the presenter window gains matching panels.

**Tech Stack:** Node 24 TypeScript (Express 5 presenter, `html` tag), browser modules in `presenter/client`,
`node --test`, Playwright.

**Spec:** docs/superpowers/specs/2026-12-15-breach-chains-design.md

## Global Constraints

- Chain file: front matter `id` (`^[a-z][a-z0-9-]{2,40}$`), `title` (≤ 80), `summary` (≤ 300); body: `## Chapter
  <n>: <title>` sections, each with the lines `lesson: <id>`, optionally `handoff: <value> | <from lesson> -> <to
  lesson>` and `notes: <text>`, and a story paragraph (≤ 400 characters, plain text with `backticks` as code); then
  `## The breach` with one paragraph (≤ 400). 3 to 6 chapters (T3-C1), numbered 1..N in order; every lesson exists and is
  live; a lesson once per chain; notes ≤ 600 (`NOTES_PAGE_MAX`); a handoff value 1 to 60 characters, no control
  characters; `from` is the previous chapter's lesson, `to` this chapter's. Anything else is a ContentError naming the
  file and line.
- Handoff test (unit): each declared value appears in the `from` lesson's Demo (a fence, a highlight, a guide value)
  or in the seed files that lesson's fences print (shop and portal `init.sql`, `targets/shop/src/a02/seed-passwords.ts`,
  `attacker/wordlists/*`, `targets/intranet/data/**`), and in the `to` lesson's Demo (a fence or a guide value).
- The three chains: `reused-password` ("One leaked table": `sqli-union-enumeration`, `md5-unsalted`,
  `idor-invoice-id`, `fail-open-authorization`, `support-agent-refund`), `insider-to-hr` ("A sprayed password reads
  the salary list": `password-spraying`, `rag-hr-leak`, `brute-force-hydra`, `brute-force-no-alert`),
  `inside-the-network` ("From one webhook form to the cache": `ssrf-port-scan`, `ssrf-link-preview`,
  `ssrf-gopher-redis`). Handoffs only where the research file (workspace `research/chains-research.md`) marks the
  link REAL; story links say "in the story" in prose.
- Storage: the agenda stays `v: 1`; the chain marker is `localStorage["owasptop10.chain"] = {"v":1,"id"}` (every
  access in `try`), honoured only while the active agenda's ids equal the chain's in order; any agenda edit or End
  talk removes it.
- Stage: `data-stage-view="chapter"`, a separate layer (like the recap layer) shown before the intro so the intro's
  and the attack steps' indexes stay unchanged, and `data-stage-view="breach"` after the last chapter's recap; both full layers over inert
  panes, keyboard ←/→/Space/Esc as the closing slides, reduced motion, fit at 1024×768 and up, focusable
  `role="region"` with a label, text server-rendered (`html` tag), counts by `textContent`.
- Presenter window: panels `chapter` and `breach` (server-rendered, notes only there), the channel's `stage.part`
  gains `"chapter"` and `"breach"` (`parseChannelMessage` updated, bounded).
- Present this chain: a different, non-empty agenda → an alertdialog first; then the agenda is written (each lesson
  in `vulnerable`), the marker set, each target of the chain reset once through `resetVariant` of its first lesson
  per target (in chapter order), then chapter 1's lesson opens on the stage's chapter slide.
- A chain page lists the needed optional services (the union of its lessons' `needs`) with one start command.
- Presenter rules: no `innerHTML`, no inline script, CSP unchanged, no third-party requests. No version bump, no push.

## Review Focus

1. A chain marker left over from another chain or an edited agenda: no chapter slide appears on a lesson that isn't
   in the active chain at that position.
2. The same lesson opened outside a talk (from its category page): no chapter slide.
3. Present this chain while a reset fails: the agenda's failure path (status, "Open it without a reset") applies.
4. A chain with a lesson whose optional service is down: the chain page names it before the talk starts.
5. Narrow screens (480 px) and the presenter window: chapter and breach slides readable, no overflow.

---

### Task 1: Chain content, parsing and the handoff test

Files: `presenter/src/content/chains.ts` (`parseChain(text, file, catalog): Chain`, `loadChains(dir, catalog):
Chain[]`), `presenter/src/content/load.ts` (load `content/chains/` after lessons; not a category folder), the three
chain files, `test/unit/chains-parse.test.ts`, `test/unit/chains-handoffs.test.ts`, fixtures under
`test/fixtures/content/chains/`. Interfaces: `Chain { id, title, summary, chapters: Chapter[], breach: string }`,
`Chapter { n, title, lessonId, story, notes?, handoff?: { value, from, to } }`; `Catalog.chains`. Tests first: every
ContentError case in the Global Constraints, then the real files load and every handoff passes. Commit "Breach
chains: chain content and honest handoffs".

### Task 2: The Chains pages and Present this chain

Files: `presenter/src/views/chains.ts` (`/chains`, `/chains/<id>`), the nav, `presenter/client/chain-start.ts`,
`presenter/client/chain-model.ts` (pure: `readChain`, `writeChain`, `chainFor(agenda, chains)`), the agenda page's
edits clearing the marker, a hidden chain index on lesson pages (`<ol hidden data-chain-index>` with the active
chain's chapters: id, n, lessonId; read by the client only with the marker), unit tests, `test/browser/chains.spec.ts`
(pages, the dialog, the start flow with resets, the services line). Commit "Breach chains: the Chains pages".

### Task 3: Chapter and breach slides, the presenter window

Files: `presenter/src/views/variant.ts` (`stageView`: the chapter and breach layers rendered for every chain that holds
the lesson, hidden; the client shows the one for the active chain), `presenter/client/guide.ts`,
`guide-state.ts` (the chapter before the intro, the breach after the recap of the last chapter), the agenda bar and
recap's next-lesson button ("Next chapter: …", "The breach"), `presenter-window.ts`/`presenter-channel.ts`, CSS;
tests: unit (state machine, channel parsing), browser (guided.spec cases for `inside-the-network`: chapter → intro →
… → recap → next chapter; the last chapter's breach slide; fit at 1024×768 and 480 px; reduced motion; the presenter
window's panels). Commit "Breach chains: chapter and breach slides".

### Task 4: Docs and the suites

README (a "Breach chains" how-to), CHANGELOG, CLAUDE.md (the chain format, the marker, the slides, the handoff test
rule), docs/backlog.md (the narrative-only chains); `npm run check`, under the stack lock the agenda, guided, chains,
presenter-window and home browser specs and a chain's walk through the stage; commit "Document breach chains".
