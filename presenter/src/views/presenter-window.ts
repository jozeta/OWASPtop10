import { html } from "../html.ts";
import type { SafeHtml } from "../html.ts";
import type { Config } from "../config.ts";
import type { CatalogEntry } from "../content/load.ts";
import type { Chain } from "../content/chains.ts";
import { listingsOf } from "../content/load.ts";
import { placeLabel } from "../../shared/category-label.ts";
import { attackSteps, fixSlide } from "../content/guide.ts";
import { STEP_NAMES } from "../content/parse.ts";
import type { Variant } from "../content/parse.ts";
import { lessonIndex } from "./agenda.ts";
import { keyShortcut, withInlineCode } from "./variant.ts";

/** One state the window can show: its kicker, caption, why, notes and what comes next. */
interface Panel {
  id: string;
  kicker: string;
  caption: SafeHtml | string;
  why?: SafeHtml | string;
  notes: string | undefined;
  /** The "Next:" line's text, or the client-filled next lesson. */
  next: SafeHtml | string;
}

const NEXT_LESSON = html`<span data-pw-next-lesson>—</span>`;
const code = (text: string) => html`${withInlineCode(text)}`;

function panelView(p: Panel): SafeHtml {
  const notes = p.notes !== undefined && p.notes !== ""
    ? html`<div class="pw-notes"><h3>Notes</h3><p>${code(p.notes)}</p></div>`
    : html`<div class="pw-notes pw-notes-none"><p class="muted">No notes for this step.</p></div>`;
  const why = p.why !== undefined && p.why !== "" ? html`<p class="pw-why">${p.why}</p>` : "";
  return html`<article class="pw-panel" data-pw-panel="${p.id}" aria-labelledby="pw-cap-${p.id}" hidden>
<p class="pw-kicker">${p.kicker}</p>
<h2 class="pw-caption" id="pw-cap-${p.id}">${p.caption}</h2>
${why}${notes}
<p class="pw-next-line"><span class="pw-next-label">${p.next === NEXT_LESSON ? "Next lesson:" : "Next:"}</span> ${p.next}</p>
</article>`;
}

/** Every state of the lesson: its five pages (the Demo with the stage closed), then the stage's intro, attack, fix and recap. */
function panels(variant: Variant): Panel[] {
  const notes = variant.meta.notes ?? {};
  const steps = attackSteps(variant);
  const fix = fixSlide(variant);
  const firstStep = steps[0]?.title ?? "The fix";
  const page = (n: number, n2: Partial<Panel>): Panel => ({
    id: `page-${n}`,
    kicker: `Lesson page, step ${n} of ${STEP_NAMES.length}`,
    caption: STEP_NAMES[n - 1]!,
    notes: undefined,
    next: n < STEP_NAMES.length ? STEP_NAMES[n]! : NEXT_LESSON,
    ...n2,
  });
  return [
    page(1, { notes: notes.what }),
    page(2, { why: "The stage is closed. Press G on the lesson to open it.", next: steps.length > 0 ? firstStep : STEP_NAMES[2] }),
    page(3, { notes: notes.why }),
    page(4, { notes: notes.fix }),
    page(5, { notes: notes.recap }),
    {
      id: "intro",
      kicker: "The stage",
      caption: `${steps.length} ${steps.length === 1 ? "step" : "steps"}, then the fix and a recap.`,
      notes: notes.what,
      next: firstStep,
    },
    ...steps.map((s, i): Panel => ({
      id: `attack-${i}`,
      kicker: `Attack, step ${i + 1} of ${steps.length}`,
      caption: s.title,
      why: s.why === "" ? undefined : code(s.why),
      notes: notes.steps?.[i + 1],
      next: steps[i + 1]?.title ?? html`The fix: ${code(fix.title)}`,
    })),
    { id: "fix", kicker: "The fix", caption: code(fix.title), why: fix.lead === "" ? undefined : code(fix.lead), notes: notes.fix, next: "The recap" },
    { id: "summary", kicker: "Recap", caption: "The recap", why: code(variant.meta.summary.fix), notes: notes.recap, next: NEXT_LESSON },
  ];
}

/**
 * The breach chains' panels (Task 3, P-F11), keyed per chain: for every chain that holds the lesson its chapter slide
 * (`chapter-<chain id>`, with the chapter's notes, which are rendered nowhere else), and on its last chapter the breach
 * slide (`breach-<chain id>`). The window shows the talk's chain only (client/presenter-window.ts).
 */
function chainPanels(variant: Variant, chains: readonly Chain[]): { chapters: Panel[]; breaches: Panel[] } {
  const chapters: Panel[] = [];
  const breaches: Panel[] = [];
  for (const chain of chains) {
    const ch = chain.chapters.find((c) => c.lessonId === variant.meta.id);
    if (!ch) continue;
    chapters.push({
      id: `chapter-${chain.id}`,
      kicker: `Chapter ${ch.n} of ${chain.chapters.length} · ${chain.title}`,
      caption: ch.title,
      why: code(ch.story),
      notes: ch.notes,
      next: `The stage's intro: ${variant.meta.title}`,
    });
    if (ch.n === chain.chapters.length) {
      breaches.push({ id: `breach-${chain.id}`, kicker: "The breach", caption: chain.title, why: code(chain.breach), notes: undefined, next: NEXT_LESSON });
    }
  }
  return { chapters, breaches };
}

const WAITING = html`<article class="pw-panel pw-waiting" data-pw-waiting>
<p class="pw-kicker">Presenter window</p>
<h2 class="pw-caption">Waiting for a lesson page…</h2>
<p class="pw-why">Open a lesson in the other window.</p>
</article>`;

/** The clock, the talk's position, the count and the three controls. */
function side(): SafeHtml {
  return html`<aside class="pw-side" aria-label="Clock and controls">
<div class="pw-clock">
<div class="pw-timer"><p class="pw-time-label" id="pw-talk-label">Talk</p><p class="pw-time" role="timer" aria-labelledby="pw-talk-label" data-pw-talk>—</p></div>
<div class="pw-timer"><p class="pw-time-label" id="pw-lesson-label">This lesson</p><p class="pw-time" role="timer" aria-labelledby="pw-lesson-label" data-pw-lesson-time>0:00</p></div>
<button type="button" class="btn btn-quiet pw-restart" data-pw-restart>Restart the clock</button>
</div>
<p class="pw-count" data-pw-count></p>
<div class="pw-controls" role="group" aria-label="The stage">
<button type="button" class="btn pw-next" data-pw-next aria-disabled="true"${keyShortcut("Space")}>Next</button>
<button type="button" class="btn btn-quiet pw-back" data-pw-back aria-disabled="true">Back</button>
<button type="button" class="btn btn-quiet pw-replay" data-pw-replay aria-disabled="true"${keyShortcut("Shift+R")}>Reset and replay to here</button>
</div>
</aside>`;
}

/**
 * The presenter window (R13 to R17): every text it shows is rendered here, from the trusted lesson; the client
 * (client/presenter-window.ts) only shows one panel, the counts, the clock and the next lesson's title. The notes are
 * rendered nowhere else (R11). `found` null: no lesson yet, the window waits for one. `chains`: the hidden chain index
 * (views/chains.ts, P-F7); `chainList`: the chains whose chapter and breach panels this lesson gets.
 */
export function presenterWindowView(catalog: CatalogEntry[], config: Config, found: { variant: Variant } | null, chains: SafeHtml | string = "", chainList: readonly Chain[] = []): SafeHtml {
  if (found === null) {
    return html`<section class="pw" data-presenter-window aria-labelledby="pw-title">
<header class="pw-head"><h1 class="pw-title" id="pw-title">Presenter window</h1><p class="pw-connection" data-pw-connection role="status">Not connected</p></header>
<div class="pw-grid"><div class="pw-now">${WAITING}</div></div>
${lessonIndex(catalog, config)}${chains}
</section>`;
  }
  const { variant } = found;
  const byChain = chainPanels(variant, chainList);
  const home = catalog.find((c) => c.variants.includes(variant));
  const place = home
    ? html`<p class="pw-place">${placeLabel({ category: home.id, categoryName: home.name, places: listingsOf(catalog, variant.meta.id).map((e) => e.id) })}</p>`
    : "";
  return html`<section class="pw" data-presenter-window data-pw-lesson="${variant.meta.id}" aria-labelledby="pw-title">
<header class="pw-head"><h1 class="pw-title" id="pw-title">${variant.meta.title}</h1>${place}<p class="pw-connection" data-pw-connection role="status">Connecting…</p><p class="pw-position" data-pw-position hidden></p></header>
<div class="pw-grid">
<div class="pw-now">
${WAITING}
${byChain.chapters.map(panelView)}${panels(variant).map(panelView)}${byChain.breaches.map(panelView)}
</div>
${side()}
</div>
<p class="lg-sr-only" data-pw-live aria-live="polite"></p>
${lessonIndex(catalog, config)}${chains}
</section>`;
}
