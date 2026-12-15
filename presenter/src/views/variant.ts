import { html, raw } from "../html.ts";
import type { SafeHtml } from "../html.ts";
import { victimUrl } from "../../shared/urls.ts";
import type { Mode } from "../../../packages/trace/src/types.ts";
import type { Config, OptionalService } from "../config.ts";
import type { CatalogEntry } from "../content/load.ts";
import { attackSteps, copyFigure, fixSlide } from "../content/guide.ts";
import { renderMarkdown } from "../content/render.ts";
import { DEMO_STEP } from "../content/parse.ts";
import type { Variant } from "../content/parse.ts";
import { firstCodeChange } from "../diff.ts";
import type { DiffLine } from "../diff.ts";
import { severityStars } from "./severity.ts";

export interface VariantViewData {
  config: Config;
  category: CatalogEntry;
  variant: Variant;
  /** 1 to 5 */
  step: number;
  mode: Mode;
  running: boolean;
  /** false when the attacker box didn't answer its health check */
  attackerRunning: boolean;
  /** Every optional service the lesson needs (`needs:`) that didn't answer its health check, in `needs:` order. */
  neededDown?: readonly OptionalService[];
  /** null when the source files could not be read (used on the Fix step and the guided stage's fix slide) */
  diff: DiffLine[] | null;
  /** The diff's files, for the fix slide's label; null when they could not be read. */
  diffFiles?: DiffFiles | null;
  /** The hidden lesson index (views/agenda.ts's lessonIndex), rendered once at startup (F4); the agenda bar reads it. */
  lessonIndex?: SafeHtml;
  /** The hidden chain index (views/chains.ts's chainIndex, P-F7): every chain; the client picks the talk's. */
  chainIndex?: SafeHtml;
  /** The stage's chapter and breach slides for every chain that holds this lesson (views/chains.ts's chainStageSlides). */
  chainSlides?: SafeHtml | string;
  /** Every other lab's listing of this lesson (content/load.ts's listingsOf), in lab order; never the home lab's. */
  alsoIn?: readonly CatalogEntry[];
}

/** The two files the diff compares: the variant's source folder (ending in "/") and each file's name. */
export interface DiffFiles {
  dir: string;
  from: string;
  to: string;
}

const DIFF_STEP = 4;

// The Victim frame may run its scripts, submit its forms, keep its own origin (so its cookies and
// storage work) and open pop-ups, but never navigate the presenter's top window. The frame is
// another origin (another port), so allow-same-origin does not let it reach the presenter.
const VICTIM_SANDBOX = "allow-scripts allow-forms allow-same-origin allow-popups";

const MODE_LABELS: Record<Mode, string> = { vulnerable: "Vulnerable", naive: "Naive fix", fixed: "Fixed" };
const MODE_KEYS: Record<Mode, string> = { vulnerable: "1", naive: "2", fixed: "3" };
/** The guided stage's parts (its pills): the attack, the fix and the recap. */
const STAGE_PARTS = [["attack", "Attack"], ["fix", "Fix"], ["summary", "Recap"]] as const;
/** The recap slide's three blocks, in order. */
const SUMMARY_BLOCKS = [["vulnerability", "Vulnerability"], ["exploit", "Exploit"], ["fix", "Fix"]] as const;

/** The page title of one step: "<n>. <step> · <variant title>" (the layout adds the site name). */
export function stepTitle(step: number, stepName: string, variantTitle: string): string {
  return `${step}. ${stepName} · ${variantTitle}`;
}

/** aria-keyshortcuts plus data-keyshortcuts, which the client uses to drop it while single-key shortcuts are off. */
export function keyShortcut(key: string): SafeHtml {
  return html` aria-keyshortcuts="${key}" data-keyshortcuts="${key}"`;
}

/** Text with `code` spans: each span becomes <code>, everything is escaped by the html tag; an unpaired backtick stays text. */
export function withInlineCode(text: string): SafeHtml[] {
  return text.split(/(`[^`]+`)/).map((part) => (part.length > 2 && part.startsWith("`") && part.endsWith("`") ? html`<code>${part.slice(1, -1)}</code>` : html`${part}`));
}

function href(id: string, step: number, mode: Mode): string {
  return `/v/${id}?step=${step}&mode=${mode}`;
}

/**
 * The command that starts services: a profiled one (R15) needs its Compose profile named. Several (A08, F1) start
 * in one command, which names each profile once.
 */
export function startCommand(services: string | readonly string[], profile?: string | readonly string[]): string {
  const names = typeof services === "string" ? [services] : services;
  const profiles = profile === undefined ? [] : [...new Set(typeof profile === "string" ? [profile] : profile)];
  return ["docker compose", ...profiles.map((p) => `--profile ${p}`), "up -d", ...names].join(" ");
}

/** "a", "a and b", "a, b and c". */
function listed(words: readonly string[]): string {
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** The pane that says what isn't running and the one command that starts it all; each service as `{ label, name, profile? }`. */
function notRunning(down: readonly { label: string; name: string; profile?: string }[]): SafeHtml {
  const what = listed(down.map((d) => `the ${d.label}`));
  const What = what.charAt(0).toUpperCase() + what.slice(1);
  const profiles = down.flatMap((d) => (d.profile === undefined ? [] : [d.profile]));
  const command = startCommand(down.map((d) => d.name), profiles);
  return html`<div class="pane-down" role="status">
<p class="pane-down-title">${What} ${down.length > 1 ? html`aren't` : html`isn't`} running.</p>
<p>Start ${down.length > 1 ? "them" : "it"} from the project folder:</p>
<figure class="cmd" data-where="host" aria-label="Command to start ${what}"><pre><code>${command}</code></pre><figcaption><button type="button" data-copy aria-label="Copy command">Copy</button></figcaption></figure>
</div>`;
}

/** Låda Glass's chevron-right (icons/chevron-right.svg), drawn inline; Back mirrors it in CSS. */
const CHEVRON = raw('<svg class="lg-icon stage-arrow" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9.5 6l6 6-6 6"/></svg>');

/**
 * The guided stage (client/guide.ts): a full-window stage, hidden until opened. One attack, then the
 * fix (owner, 2026-11-30): the card holds the narration (the intro, one item per fence of the Demo's
 * Vulnerable part, in order, and the closing fix slide) and the right-hand box, which the Victim panel
 * is laid over (CSS), so one live view shows at a time, and which holds the fix slide's diff; the bar
 * holds the Attack, Fix and Recap pills, the count, a small menu and the round Back and Next. The second
 * closing slide is the recap, from the lesson's summary-* keys (a layer over the whole card, so neither
 * pane is resized); data-closing="2" is the number of closing slides the client counts. Plain escaped
 * text and data-* attributes only; the client moves the deck's own figure into a step's slot, so its
 * real buttons are what acts. data-fences counts every Demo fence, so the client can check the deck. A breach
 * chain's chapter and breach slides (`chainSlides`) are more layers like the recap, hidden; the client shows the
 * talk's chain only, and data-closing stays 2 (P-F8).
 */
function stageView(variant: Variant, diff: DiffLine[] | null, files: DiffFiles | null, chainSlides: SafeHtml | string): SafeHtml {
  const steps = attackSteps(variant);
  const items = steps.map(
    (s) =>
      html`<li data-guide-step data-n="${s.n}" data-where="${s.where}" data-figure="${s.figure}" data-mode="${s.mode}" data-caption="${s.caption}"${s.botIndex !== undefined ? html` data-bot-index="${s.botIndex}"` : ""}${s.field !== undefined ? html` data-field="${s.field}"` : ""}${s.submit !== undefined ? html` data-submit="${s.submit}"` : ""}${s.highlight !== undefined ? html` data-highlight="${s.highlight}"` : ""}${s.wait !== undefined ? html` data-wait="${s.wait}"` : ""} hidden><p class="stage-kicker guide-perspective"></p>${s.section !== "" ? html`<p class="guide-section">${s.section}</p>` : ""}<h3 class="guide-caption">${s.title}</h3>${s.lead !== "" ? html`<p class="guide-lead">${s.lead}</p>` : ""}<div class="guide-slot" data-guide-slot></div><p class="guide-state" data-guide-state></p>${s.why !== "" ? html`<p class="guide-why">${withInlineCode(s.why)}</p>` : ""}</li>`,
  );
  const summary = variant.meta.summary;
  const closing = 2;
  const pills = STAGE_PARTS.map(
    ([part, name], i) => html`<li class="stage-pill" data-stage-pill="${part}"${i === 0 ? raw(' aria-current="step"') : ""}><span class="stage-pill-n">${i + 1}</span> <span class="stage-pill-name">${name}</span></li>`,
  );
  // The closing slide: the Fix step's text on the left, the real diff (the Fix step's renderer) on the right.
  const fix = fixSlide(variant);
  const fixNarration = html`<div class="guide-fix" data-guide-fix hidden><p class="stage-kicker guide-perspective">The fix</p><h3 class="guide-caption">${withInlineCode(fix.title)}</h3>${fix.lead !== "" ? html`<p class="guide-lead">${withInlineCode(fix.lead)}</p>` : ""}${fix.points.length > 0 ? html`<ul class="guide-fix-points">${fix.points.map((p) => html`<li>${withInlineCode(p)}</li>`)}</ul>` : ""}</div>`;
  const fixCode = html`<div class="stage-fix-code" data-stage-fix-code hidden>${files !== null ? html`<p class="stage-fix-file"><span class="stage-fix-dir">${files.dir}</span>${files.from} → ${files.to}</p>` : ""}<div class="stage-fix-scroll" tabindex="0" role="region" aria-label="The fix in code">${diffView(diff, true)}</div></div>`;
  // The recap: the lesson's title, its three summaries, and its severity and CWE (the Recap's own link text, as text).
  const recap = html`\n<div class="stage-summary" data-guide-summary role="region" aria-label="Recap" tabindex="0" hidden><div class="stage-summary-inner"><p class="stage-kicker">Recap</p><h2 class="stage-summary-title">${variant.meta.title}</h2><ol class="stage-summary-blocks">${SUMMARY_BLOCKS.map(([key, name]) => html`<li class="stage-summary-block" data-summary="${key}"><h3>${name}</h3><p>${withInlineCode(summary[key])}</p></li>`)}</ol><p class="stage-summary-foot">${severityStars(variant.meta.severity, variant.meta.severityReason, true)}<span class="severity-reason">${variant.meta.severityReason}</span><span class="stage-summary-cwe">${variant.recapCwe.text}</span></p><p class="stage-next-lesson" data-guide-next-lesson-row hidden><button type="button" class="btn stage-next-lesson-button" data-guide-next-lesson${keyShortcut("N")}>Next lesson</button></p></div></div>`;
  return html`<div class="stage" id="guide" data-guide data-fences="${variant.guide.length}" data-closing="${closing}" data-stage-view="victim" data-theme="dark" role="region" aria-labelledby="stage-title" hidden>
<div class="stage-card">
<section class="stage-narration" aria-label="Narration" aria-live="off" tabindex="0">
<div class="stage-intro" data-guide-intro><p class="stage-kicker">Guided presentation</p><h2 class="stage-title" id="stage-title">${variant.meta.title}</h2><p class="stage-lead">${steps.length} ${steps.length === 1 ? "step" : "steps"}, then the fix and a recap. Press → to start.</p></div>
<ol class="guide-steps">${items}</ol>
${fixNarration}
</section>
<div class="stage-view" data-stage-box>${fixCode}</div>${recap}${chainSlides}
</div>
<div class="stage-shield" data-stage-shield aria-hidden="true"></div>
<p class="stage-bot" data-stage-bot role="status" hidden></p>
<nav class="stage-bar" aria-label="Guided presentation">
<ol class="stage-pills">${pills}</ol>
<p class="stage-modepos" data-stage-modepos aria-hidden="true"></p>
<p class="stage-count" data-guide-count>Step 0 / ${steps.length + closing}</p>
<p class="stage-agenda" data-stage-agenda role="status" hidden></p>
<div class="stage-more"><button type="button" class="stage-menu-button" data-stage-menu aria-expanded="false" aria-controls="stage-menu">More</button>
<div class="stage-menu" id="stage-menu" hidden><button type="button" class="stage-menu-item" data-guide-replay${keyShortcut("Shift+R")}>Reset and replay to here</button><button type="button" class="stage-menu-item" data-guide-presenter-window${keyShortcut("W")}>Presenter window</button><button type="button" class="stage-menu-item" data-guide-exit>Exit</button></div></div>
<button type="button" class="stage-round stage-back" data-guide-back aria-label="Back">${CHEVRON}</button><button type="button" class="stage-round stage-next" data-guide-next aria-label="Next">${CHEVRON}</button>
</nav>
</div>
<p class="lg-sr-only" data-guide-live aria-live="polite"></p>`;
}

/** The real diff; `markFirst` marks its first change of code (the fix slide opens there, guide.ts). */
function diffView(diff: DiffLine[] | null, markFirst = false): SafeHtml {
  if (diff === null) return html`<p class="muted">The source isn't available to compare.</p>`;
  const first = markFirst ? firstCodeChange(diff) : -1;
  // No newline between the spans: they are display:block inside <pre>, so one would add a blank line.
  return html`<pre class="diff" role="group" aria-label="Vulnerable code compared with fixed code"><code>${diff.map(
    (l, i) => html`<span class="diff-line ${l.type}"${i === first ? raw(" data-first-code") : ""}>${l.text}</span>`,
  )}</code></pre>`;
}

function cweLink(cwe: string): SafeHtml {
  const n = /^CWE-(\d+)$/.exec(cwe)?.[1];
  return n ? html`<a href="https://cwe.mitre.org/data/definitions/${n}.html" rel="noopener noreferrer">${cwe}</a>` : html`<span>${cwe}</span>`;
}

/** Both panes, or one of them with the whole height (client/pane-layout.ts keeps the choice). */
function layoutControl(): SafeHtml {
  return html`<div class="pane-layout" data-pane-layout role="group" aria-label="Panes to show"><button type="button" class="btn btn-quiet" data-layout="both" aria-pressed="true">Both</button><button type="button" class="btn btn-quiet" data-layout="victim" aria-pressed="false">Victim only</button><button type="button" class="btn btn-quiet" data-layout="attacker" aria-pressed="false">Attacker only</button></div>`;
}

function resetControl(variantId: string, label: string): SafeHtml {
  return html`<div class="reset">
<button type="button" class="btn btn-quiet btn-reset" data-reset data-variant="${variantId}" aria-expanded="false" aria-controls="reset-confirm"${keyShortcut("R")} title="Reset (R)">Reset the lab</button>
<div class="reset-confirm" id="reset-confirm" data-reset-confirm role="alertdialog" aria-labelledby="reset-title" aria-describedby="reset-text" hidden>
<p class="reset-title" id="reset-title" tabindex="-1">Reset the ${label}?</p>
<p id="reset-text">It restarts the ${label} from its image and reloads its data. Anything changed during the demo is lost.</p>
<div class="reset-actions"><button type="button" class="btn btn-danger" data-reset-yes>Reset the ${label}</button><button type="button" class="btn btn-quiet" data-reset-cancel>Cancel</button></div>
</div>
<p class="reset-status" data-reset-status role="status" aria-live="polite"></p>
</div>`;
}

/**
 * The talk's bar (client/agenda-bar.ts): hidden unless a started agenda lists this lesson; then "Lesson n of N · <talk>",
 * the planned modes, and the previous and next lesson. The client writes the texts.
 */
function agendaBar(): SafeHtml {
  return html`<div class="agenda-bar" data-agenda-bar hidden>
<p class="agenda-bar-where"><span class="agenda-bar-pos" data-agenda-position></span><span class="agenda-bar-modes" data-agenda-modes></span></p>
<div class="agenda-bar-moves"><button type="button" class="btn btn-quiet agenda-bar-prev" data-agenda-prev${keyShortcut("Shift+N")}>Previous lesson</button><button type="button" class="btn agenda-bar-next" data-agenda-next${keyShortcut("N")}>Next lesson</button></div>
<p class="agenda-bar-status" data-agenda-status role="status" aria-live="polite"></p>
</div>`;
}

/** The switch for the single-key shortcuts (R P H C G N W 1 2 3); the client keeps it in step with localStorage. */
export function shortcutsToggle(): SafeHtml {
  return html`<button type="button" class="toggle-button" data-shortcuts-toggle aria-pressed="true">Single-key shortcuts</button>`;
}

export function variantView(d: VariantViewData): SafeHtml {
  const { variant, step, mode } = d;
  const meta = variant.meta;
  const current = variant.steps[step - 1]!;
  const service = d.config.services.find((s) => s.name === meta.target);
  const label = service?.label ?? meta.target;
  const showVictim = step >= 2 && step <= 4;
  // The guided stage: Demo step only, with the panes, when the Demo has commands. The client shows
  // its button only in projector mode.
  const withGuide = step === DEMO_STEP && showVictim && attackSteps(variant).length > 0;
  // C on the Demo step copies the lesson's payload (copy: in the front matter, else the first victim fence).
  const copy = step === DEMO_STEP ? copyFigure(variant) : undefined;

  const stepLinks = variant.steps.map(
    (s, i) =>
      html`<li><a data-step="${i + 1}" href="${href(meta.id, i + 1, mode)}"${i + 1 === step ? raw(' aria-current="step"') : ""}${i + 1 === DEMO_STEP && attackSteps(variant).length > 0 ? raw(" data-has-stage") : ""}><span class="step-n">${i + 1}</span><span class="step-name">${s.name}</span></a></li>`,
  );
  const switchLinks = meta.modes.map(
    (m) => html`<a data-mode="${m}" href="${href(meta.id, step, m)}"${m === mode ? raw(' aria-current="true"') : ""}${keyShortcut(MODE_KEYS[m])}>${MODE_LABELS[m]}</a>`,
  );
  // A lesson that needs optional services (the converter, A08's) can't run its Demo without them: the pane names
  // every one that is down and gives one command that starts them all.
  const neededDown = d.neededDown ?? [];
  let victim: SafeHtml;
  if (!d.running) victim = notRunning([{ label, name: meta.target }]);
  else if (neededDown.length > 0) victim = notRunning(neededDown);
  else victim = html`<iframe data-victim data-variant="${meta.id}" data-entry="${meta.entry}" data-origin="${d.config.origins[meta.target]}" data-attacker-origin="${d.config.origins.collector}" data-mail-origin="${d.config.origins.mail}" src="${victimUrl(d.config.origins[meta.target], meta.id, mode, meta.entry)}" title="The ${label}, in ${MODE_LABELS[mode].toLowerCase()} mode" sandbox="${VICTIM_SANDBOX}" referrerpolicy="no-referrer"></iframe>`;
  // The client sets src from data-src once it listens for "load", so the placeholder can't miss it.
  const terminal = d.attackerRunning
    ? html`<p class="frame-loading" data-terminal-loading>Connecting to the attacker terminal…</p><iframe data-terminal data-src="${d.config.origins.terminal}/" tabindex="-1" title="Attacker terminal: a Kali Linux shell on the lab network" referrerpolicy="no-referrer"></iframe>`
    : notRunning([{ label: "attacker box", name: "attacker" }]);
  // The terminal keeps every key it gets (Tab and Escape included), so it is out of the tab order:
  // this button is the way in, and the hint says the way out (browsers move focus to their address
  // bar with F6 on Windows and Linux, ⌘L on a Mac; Tab then returns to the page).
  const terminalFocus = d.attackerRunning
    ? html`<button type="button" class="btn btn-quiet btn-terminal" data-terminal-focus aria-describedby="terminal-exit">Go to the terminal</button>`
    : "";
  const terminalHint = d.attackerRunning
    ? html`<p class="terminal-hint" id="terminal-exit">To leave the terminal: click outside it, or press F6 (⌘L on a Mac), then Tab.</p>`
    : "";

  // The crumbs and the header are one block: in projector mode the client moves it into the fixed
  // top bar (client/lesson-bar.ts), where the title is cut with an ellipsis and its title attribute
  // gives the whole of it on hover; focusing it there shows it in full. A div, not a <header>: in the
  // bar it sits inside the site's banner.
  return html`<section class="page lesson" data-lesson="${meta.id}" data-step="${step}" data-mode="${mode}">
<div class="lesson-title" data-lesson-title>
<nav class="crumbs" aria-label="Breadcrumb"><a href="/c/${meta.category}">${d.category.label} ${d.category.name}</a><span class="crumb-here">${meta.vulnerability}</span></nav>
<div class="lesson-head">
<h1 title="${meta.title}">${meta.title}</h1>
<p class="lesson-meta"><span class="lesson-vuln">${meta.vulnerability}</span>${cweLink(meta.cwe)}${/^https:\/\//.test(meta.cheatsheet) ? html`<a href="${meta.cheatsheet}" rel="noopener noreferrer">OWASP cheat sheet</a>` : ""}</p>
<p class="lesson-severity">${severityStars(meta.severity, meta.severityReason, true)}<span class="severity-reason">${meta.severityReason}</span></p>
</div>
</div>
${(d.alsoIn ?? []).map((e) => html`<p class="lesson-also">In the ${e.listedAs}: <a href="/c/${e.id}">${e.label} ${e.name}</a></p>`)}
<nav class="steps-nav" aria-label="Lesson steps"><ol class="steps">${stepLinks}</ol></nav>
${agendaBar()}
<div class="lesson-body${showVictim ? " with-victim" : ""}">
<article class="deck" data-deck${copy !== undefined ? html` data-copy-figure="${copy}"` : ""}>
<div class="deck-head"><h2 class="deck-title"><span class="deck-n">${step}</span>${current.name}</h2>${withGuide ? html`<button type="button" class="btn guide-start" data-guide-start aria-controls="guide" aria-expanded="false"${keyShortcut("G")} title="Guided presentation (G)">Guided presentation</button><p class="guide-start-status" data-guide-start-status role="status"></p>` : ""}</div>
<div class="prose">
${renderMarkdown(current.markdown)}
</div>
${step === DIFF_STEP ? diffView(d.diff) : ""}
</article>
${withGuide ? stageView(variant, d.diff, d.diffFiles ?? null, d.chainSlides ?? "") : ""}
${showVictim
    ? html`<div class="victim-panel" data-current-mode="${mode}">
<section class="pane pane-victim" data-theme="light" aria-labelledby="victim-title">
<div class="pane-head"><span class="pane-dot" aria-hidden="true"></span><h2 class="pane-title" id="victim-title">Victim <span class="pane-sub">Nordvik ${label}</span></h2>
${d.running ? html`<p class="victim-address"><span class="lg-sr-only">Address: </span><span class="address-url"><span class="address-text" data-victim-address>${victimUrl(d.config.origins[meta.target], meta.id, mode, meta.entry)}</span></span></p>` : ""}
<div class="switch" data-switch role="group" aria-label="Mode">${switchLinks}</div></div>
<div class="victim-frame">${victim}</div>
</section>
<section class="pane pane-attacker" aria-labelledby="attacker-title">
<div class="pane-head"><span class="pane-dot pane-dot-attacker" aria-hidden="true"></span><h2 class="pane-title" id="attacker-title">Attacker <span class="pane-sub">Kali terminal</span></h2>${terminalFocus}</div>
<div class="terminal-frame">${terminal}</div>
${terminalHint}
</section>
<section class="trace" aria-labelledby="trace-title"><h2 class="trace-title" id="trace-title">What the ${label} did</h2><ol class="trace-rows" data-trace data-variant="${meta.id}" role="log" tabindex="0" aria-label="What the ${label} did"></ol><p class="trace-empty" data-trace-empty>Nothing yet. Run the attack and the ${label}'s queries show up here.</p></section>
<div class="panel-tools">${resetControl(meta.id, label)}${layoutControl()}</div>
</div>`
    : ""}
${withGuide ? html`<div class="guide-pointer" data-guide-pointer aria-hidden="true" hidden></div>` : ""}
</div>
<div class="keys-bar">
<p class="keys" aria-hidden="true"><span><kbd class="lg-kbd">←</kbd><kbd class="lg-kbd">→</kbd> step</span>${showVictim ? html`<span><kbd class="lg-kbd">1</kbd><kbd class="lg-kbd">2</kbd><kbd class="lg-kbd">3</kbd> mode</span><span><kbd class="lg-kbd">R</kbd> reset</span>` : ""}<span><kbd class="lg-kbd">P</kbd> projector</span><span><kbd class="lg-kbd">H</kbd> hint</span><span><kbd class="lg-kbd">C</kbd> copy</span><span data-agenda-key hidden><kbd class="lg-kbd">N</kbd> next lesson</span></p>
${shortcutsToggle()}<a href="/about#shortcuts">All shortcuts</a>
</div>
${d.lessonIndex ?? ""}${d.chainIndex ?? ""}
</section>`;
}
