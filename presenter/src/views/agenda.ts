import { html } from "../html.ts";
import type { SafeHtml } from "../html.ts";
import type { Config } from "../config.ts";
import type { CatalogEntry } from "../content/load.ts";
import { listingIn } from "../content/load.ts";
import { attackSteps } from "../content/guide.ts";
import type { Variant } from "../content/parse.ts";
import { LAB_2025 } from "../catalog/labs.ts";

/**
 * The hidden lesson index (R4): one `li` per lesson with the facts the agenda needs, all from the trusted
 * catalog, so the client needs no API. client/lesson-index.ts reads it; `data-reset-before="true"` only on a lesson with
 * the key, a missing one is false.
 */
export function lessonIndex(catalog: CatalogEntry[], config: Config): SafeHtml {
  const items = catalog.flatMap((c) =>
    c.variants.map((v) => {
      const m = v.meta;
      const label = config.services.find((s) => s.name === m.target)?.label ?? m.target;
      const in2025 = listingIn(catalog, LAB_2025, m.id);
      const place2025 = in2025 ? html` data-category-2025="${in2025.id}" data-category-2025-name="${in2025.name}"` : "";
      return html`<li data-id="${m.id}" data-title="${m.title}" data-category="${c.id}" data-category-name="${c.name}"${place2025} data-target="${m.target}" data-target-label="${label}" data-modes="${m.modes.join(",")}" data-stage="${attackSteps(v).length > 0 ? "true" : "false"}"${m.resetBefore ? html` data-reset-before="true"` : ""}></li>`;
    }),
  );
  return html`<ol hidden data-lesson-index>${items}</ol>`;
}

/** The hidden description of the "Resets first" badge (the picker's and the talk's rows, client/agenda-page.ts). */
export const RESETS_DESC_ID = "agenda-resets-desc";

/** A grouping's category: its label (never the raw id, P-F11) and name as the legend, and the lesson count. */
function categoryFieldset(c: CatalogEntry, lessons: Variant[], item: (v: Variant) => SafeHtml): SafeHtml {
  return html`<fieldset class="agenda-category" data-agenda-category="${c.id}">
<legend><span class="agenda-cat-id">${c.label}</span> <span class="agenda-cat-name">${c.name}</span> <span class="agenda-cat-count">${lessons.length} ${lessons.length === 1 ? "lesson" : "lessons"}</span></legend>
<ul class="agenda-picks">${lessons.map(item)}</ul>
</fieldset>`;
}

/** A lesson's one checkbox; client/agenda-page.ts's applyGrouping moves it between the groupings' slots. */
function pick(v: Variant): SafeHtml {
  return html`<div class="agenda-pick"><input type="checkbox" id="pick-${v.meta.id}" data-agenda-pick value="${v.meta.id}"${v.meta.resetBefore ? html` aria-describedby="${RESETS_DESC_ID}"` : ""}><label for="pick-${v.meta.id}"><span class="agenda-pick-title">${v.meta.title}</span> <span class="agenda-pick-vuln">${v.meta.vulnerability}</span>${v.meta.resetBefore ? html` <span class="agenda-badge">Resets first</span>` : ""}</label></div>`;
}

const slot = (v: Variant, inner: SafeHtml | string = ""): SafeHtml => html`<li class="agenda-slot" data-pick-slot="${v.meta.id}">${inner}</li>`;

/**
 * The lessons to pick from, in two groupings: by home category (every lab's categories with lessons of their own;
 * these slots hold the checkboxes) and, hidden, by the 2025 lab's categories (empty slots). Each lesson has one
 * checkbox in the document, which the toggle moves. The toggle is rendered only when the 2025 lab lists lessons, and
 * hidden until the client shows it.
 */
function picker(catalog: CatalogEntry[]): SafeHtml {
  const homes = catalog.filter((c) => c.variants.length > 0);
  const by2025 = catalog.filter((c) => c.labId === LAB_2025 && c.shown.length > 0);
  const choice = by2025.length > 0
    ? html`<fieldset class="agenda-grouping" data-agenda-grouping-choice hidden>
<legend>Group lessons by</legend>
<span class="agenda-grouping-option"><input type="radio" name="agenda-grouping" id="agenda-grouping-2021" value="2021" checked><label for="agenda-grouping-2021">2021 edition</label></span>
<span class="agenda-grouping-option"><input type="radio" name="agenda-grouping" id="agenda-grouping-2025" value="2025"><label for="agenda-grouping-2025">2025 edition</label></span>
</fieldset>
`
    : "";
  return html`${choice}<div class="agenda-grouping-list" data-agenda-grouping="2021">${homes.map((c) => categoryFieldset(c, c.variants, (v) => slot(v, pick(v))))}</div>
<div class="agenda-grouping-list" data-agenda-grouping="2025" hidden>${by2025.map((c) => categoryFieldset(c, c.shown, (v) => slot(v)))}</div>`;
}

/** The Agenda page (/agenda): the talk on one side, the lessons to pick from on the other. client/agenda-page.ts drives it. */
export function agendaView(catalog: CatalogEntry[], config: Config): SafeHtml {
  return html`<section class="page agenda" aria-labelledby="agenda-title">
<header class="agenda-head">
<h1 id="agenda-title">Agenda</h1>
<p class="lead">Plan a talk: tick the lessons to show, put them in order and choose each one's modes. Start talk opens the first lesson, and N moves to the next.</p>
<span id="${RESETS_DESC_ID}" hidden>Resets its system before it opens.</span>
<p class="agenda-note" data-agenda-storage-note hidden>This browser won't remember the agenda. Export it to keep it.</p>
</header>
<div class="agenda-cols">
<section class="agenda-talk" aria-labelledby="agenda-talk-title">
<h2 id="agenda-talk-title" tabindex="-1">Your talk</h2>
<div class="agenda-field"><label for="agenda-name">Talk name</label><input type="text" id="agenda-name" maxlength="80" data-agenda-name autocomplete="off" spellcheck="false" data-1p-ignore data-bwignore data-lpignore="true" data-form-type="other"></div>
<p class="agenda-empty" data-agenda-empty>No lessons yet. Tick lessons under Lessons to add them.</p>
<ol class="agenda-list" data-agenda-list aria-labelledby="agenda-talk-title"></ol>
<div class="agenda-actions">
<button type="button" class="btn" data-agenda-start aria-disabled="true">Start talk</button>
<button type="button" class="btn btn-quiet" data-agenda-end hidden>End talk</button>
<button type="button" class="btn btn-quiet" data-agenda-export aria-disabled="true">Export</button>
<span class="agenda-import"><input type="file" class="agenda-file" id="agenda-import" accept="application/json,.json" data-agenda-import><label class="btn btn-quiet" for="agenda-import">Import…</label></span>
<button type="button" class="btn btn-quiet" data-agenda-clear aria-expanded="false" aria-controls="agenda-clear-confirm">Clear</button>
<a class="btn btn-quiet" href="/presenter-window" data-agenda-presenter-window>Presenter window</a>
</div>
<div class="reset-confirm agenda-confirm" id="agenda-clear-confirm" role="alertdialog" aria-labelledby="agenda-clear-title" aria-describedby="agenda-clear-text" data-agenda-clear-confirm hidden>
<p class="reset-title" id="agenda-clear-title">Clear the agenda?</p>
<p id="agenda-clear-text">It removes every lesson and the talk's name from this browser. An exported file keeps its copy.</p>
<div class="reset-actions"><button type="button" class="btn btn-danger" data-agenda-clear-yes>Clear the agenda</button><button type="button" class="btn btn-quiet" data-agenda-clear-cancel>Cancel</button></div>
</div>
<p class="agenda-status" data-agenda-status role="status" aria-live="polite"></p>
</section>
<section class="agenda-lessons" aria-labelledby="agenda-lessons-title">
<h2 id="agenda-lessons-title">Lessons</h2>
${picker(catalog)}
</section>
</div>
${lessonIndex(catalog, config)}
</section>`;
}
