# Breach chains: design

Date: 2026-12-15. Status: approved by the owner's pick ("add 1,4,5,13": 13 = breach chains) and standing direction
("continue with the plans and build, don't stop to ask me questions"). Decisions the owner has not seen are marked
**(call)** and recorded as rulings.

## Intent

A single lesson shows one flaw; a real breach is several small ones in a row. A breach chain presents existing
lessons as one story of an attack on Nordvik — initial access, escalation, impact — with a chapter slide before each
lesson that says where the attacker is and what they carry from the last chapter, and a closing slide that shows the
whole path and that any one Fix would have broken it.

## Goals

- **Chains as content**: `content/chains/<id>.md`, each with a title, a one-paragraph summary, chapters (one lesson
  each, in order) and a closing "The breach" slide.
- **Honest handoffs**: a chapter that says "with X from the last chapter" declares X as a handoff (`value`, from
  lesson, to lesson), and a unit test checks that X really is in both lessons (the earlier lesson's Demo shows it:
  a fence's output, a highlight or the page it lands on; the later lesson's Demo uses it: a fence or a guide field).
  A link that is only the story's says so ("in the story") and declares no value. No shared state is added: every
  lesson keeps its own per-mode state.
- **Present a chain as a talk**: a **Chains** page (`/chains`, in the nav after Agenda) lists the chains; a chain's
  page (`/chains/<id>`) shows its chapters, their lessons and handoffs, and **Present this chain**, which writes the
  chain as the active agenda (each lesson in Vulnerable) and marks it as a chain.
- **Chapter slides on the stage**: when the active agenda is a chain and holds the lesson, the stage opens on a
  **chapter slide** (kicker "Chapter n of N", the chapter's title, its story paragraph, the handoff value when there is
  one) before the lesson's intro; after the last chapter's recap, a **breach slide** lists every chapter's flaw and
  its Fix ("Any one of these fixes breaks the chain."). The presenter window shows the chapter's notes.
- **Three chains** **(call)**:
  1. `reused-password` — "One leaked table": `sqli-union-enumeration` → `md5-unsalted` → `idor-invoice-id` →
     `fail-open-authorization` → `support-agent-refund` (Anna's cracked `midsommar-pole-7` signs in on the portal;
     the invoice ids are not claimed as the same).
  2. `insider-to-hr` — "A sprayed password reads the salary list": `password-spraying` → `rag-hr-leak` →
     `brute-force-hydra` → `brute-force-no-alert` (Mattias's `Vinter2021!`; Linnea is a story link; the hydra
     replay finds the same `Kanelbulle1`).
  3. `inside-the-network` — "From one webhook form to the cache": `ssrf-port-scan` → `ssrf-link-preview` →
     `ssrf-gopher-redis` (the hosts the scan finds are the ones attacked).

## Non-goals

- No shared state across lessons, no new target code, no new service.
- No chain that the research found only narrative (the CI/CD lessons; Erik's hotel story turns narrative after its
  first link) **(call)**: backlog, with the research's notes.
- No new reset machinery beyond what the agenda has, except that **presenting a chain resets each of its targets
  once before chapter 1** **(call)**, since earlier lessons of a talk may have changed shared rows (the research's
  hazards: `horizontal-password`, `mass-assignment`, the CSRF lessons); `reset-before` lessons inside a chain still
  reset as in any talk.

## Constraints

- The presenter stays non-vulnerable: chain text is server-rendered with the `html` tag, the client fills only counts
  and positions with `textContent`, no new script source, CSP unchanged.
- The agenda's storage format and file format stay `v: 1`: the chain marker is its own key
  (`localStorage["owasptop10.chain"] = {"v":1,"id"}`), every access in `try`, read only when the active agenda's lesson
  list equals the chain's; any edit of the agenda drops the marker.
- Chapter slides and the breach slide follow the stage's existing rules: keyboard (→/Space/←, Esc), reduced motion,
  fit without scrolling from 1024×768 up, `data-stage-view` values `chapter` and `breach`, both panes inert behind
  them, Back and Reset-and-replay semantics unchanged for the lesson's own steps.
- Chain content rules (a ContentError at start otherwise): every lesson id exists and is live; a lesson appears once
  per chain; 3 to 6 chapters (T3-C1: the breach slide fits 1024×768); story text at most 400 characters per chapter, notes at most 600; a handoff's value 1 to
  60 characters; the handoff test is a unit test over the content files.
- No version bump, no push.

## Approaches

1. **Chains as curated agendas with chapter slides, honest handoffs checked by a test (chosen):** no shared state,
   reuses the agenda, the stage and the presenter window; the story is as real as the data really is.
2. **A shared "chain" mode where one lesson's result feeds the next:** the most realistic, but it needs a fourth
   scope in every target and lesson, breaks per-mode isolation and its reset story; the research shows most handoffs
   are already real without it.
3. **A separate long lesson per chain:** duplicates fences and Fix diffs, and every change to a lesson would need two
   edits.

## Builder-check answers (calls)

1. A handoff that appears only in a fence's output (Anna's `midsommar-pole-7` from John in `md5-unsalted`) is
   checked by the test against the seeds that produce it (the shop's and the portal's seeds, the wordlist), and no
   existing lesson's highlight changes; the chapter slide names the value, so the room sees it.
2. **Present this chain** over a different, non-empty agenda asks first (an alertdialog like Clear's: "Replace your
   talk “<name>” with this chain?"); then it resets the chain's targets and opens chapter 1.
3. A chain page lists the optional services its lessons need (the lesson page's `needs` mechanism and start command);
   browser tests of the chain slides use `inside-the-network`, which needs none.

## Left to the builder

- The chapter and breach slides' layout (in the stage's look), the Chains pages' layout and copy, the exact handoff
  declarations and story text, which highlight (if any) a lesson needs added so a real handoff is visible on screen
  (for example `md5-unsalted`'s cracked password), and the content file's syntax (front matter for the chain,
  `## Chapter n: <title>` sections with `lesson:`, `handoff:` and `notes:` lines, `## The breach`).
