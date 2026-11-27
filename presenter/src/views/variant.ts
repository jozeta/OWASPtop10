import { html, raw } from "../html.ts";
import type { SafeHtml } from "../html.ts";
import { victimUrl } from "../../shared/urls.ts";
import type { Mode } from "../../../packages/trace/src/types.ts";
import type { Config } from "../config.ts";
import type { CatalogEntry } from "../content/load.ts";
import { renderMarkdown } from "../content/render.ts";
import type { Variant } from "../content/parse.ts";
import type { DiffLine } from "../diff.ts";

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
  /** null when the source files could not be read (only used on the Fix step) */
  diff: DiffLine[] | null;
}

const DIFF_STEP = 4;

const MODE_LABELS: Record<Mode, string> = { vulnerable: "Vulnerable", naive: "Naive fix", fixed: "Fixed" };

function href(id: string, step: number, mode: Mode): string {
  return `/v/${id}?step=${step}&mode=${mode}`;
}

function notRunning(label: string, service: string): SafeHtml {
  return html`<div class="pane-down" role="status">
<p class="pane-down-title">The ${label} isn't running.</p>
<p>Start it from the project folder:</p>
<figure class="cmd" data-where="host"><pre><code>docker compose up -d ${service}</code></pre><figcaption><button type="button" data-copy>Copy</button></figcaption></figure>
</div>`;
}

function diffView(diff: DiffLine[] | null): SafeHtml {
  if (diff === null) return html`<p class="muted">The source isn't available to compare.</p>`;
  // No newline between the spans: they are display:block inside <pre>, so one would add a blank line.
  return html`<pre class="diff" aria-label="Vulnerable code compared with fixed code"><code>${diff.map(
    (l) => html`<span class="diff-line ${l.type}">${l.text}</span>`,
  )}</code></pre>`;
}

function cweLink(cwe: string): SafeHtml {
  const n = /^CWE-(\d+)$/.exec(cwe)?.[1];
  return n ? html`<a href="https://cwe.mitre.org/data/definitions/${n}.html" rel="noopener noreferrer">${cwe}</a>` : html`<span>${cwe}</span>`;
}

function resetControl(variantId: string, label: string): SafeHtml {
  return html`<div class="reset">
<button type="button" class="btn btn-quiet btn-reset" data-reset data-variant="${variantId}" aria-haspopup="dialog" title="Reset (R)">Reset the lab</button>
<div class="reset-confirm" data-reset-confirm role="alertdialog" aria-labelledby="reset-title" aria-describedby="reset-text" hidden>
<p class="reset-title" id="reset-title" tabindex="-1">Reset the ${label}?</p>
<p id="reset-text">It restarts the ${label} from its image and reloads its data. Anything changed during the demo is lost.</p>
<div class="reset-actions"><button type="button" class="btn btn-danger" data-reset-yes>Reset the ${label}</button><button type="button" class="btn btn-quiet" data-reset-cancel>Cancel</button></div>
</div>
<p class="reset-status" data-reset-status role="status" aria-live="polite"></p>
</div>`;
}

export function variantView(d: VariantViewData): SafeHtml {
  const { variant, step, mode } = d;
  const meta = variant.meta;
  const current = variant.steps[step - 1]!;
  const service = d.config.services.find((s) => s.name === meta.target);
  const label = service?.label ?? meta.target;
  const showVictim = step >= 2 && step <= 4;

  const stepLinks = variant.steps.map(
    (s, i) =>
      html`<li><a data-step="${i + 1}" href="${href(meta.id, i + 1, mode)}"${i + 1 === step ? raw(' aria-current="step"') : ""}><span class="step-n">${i + 1}</span><span class="step-name">${s.name}</span></a></li>`,
  );
  const switchLinks = meta.modes.map(
    (m) => html`<a data-mode="${m}" href="${href(meta.id, step, m)}"${m === mode ? raw(' aria-current="true"') : ""}>${MODE_LABELS[m]}</a>`,
  );
  const victim = d.running
    ? html`<iframe data-victim data-variant="${meta.id}" data-entry="${meta.entry}" data-origin="${d.config.origins[meta.target]}" src="${victimUrl(d.config.origins[meta.target], meta.id, mode, meta.entry)}" title="The ${label}, in ${MODE_LABELS[mode].toLowerCase()} mode" referrerpolicy="no-referrer"></iframe>`
    : notRunning(label, meta.target);
  // The client sets src from data-src once it listens for "load", so the placeholder can't miss it.
  const terminal = d.attackerRunning
    ? html`<p class="frame-loading" data-terminal-loading>Connecting to the attacker terminal…</p><iframe data-terminal data-src="${d.config.origins.terminal}/" title="Attacker terminal: a Kali Linux shell on the lab network" referrerpolicy="no-referrer"></iframe>`
    : notRunning("attacker box", "attacker");

  return html`<section class="page lesson">
<nav class="crumbs" aria-label="Breadcrumb"><a href="/c/${meta.category}">${d.category.id} ${d.category.name}</a><span class="crumb-here">${meta.vulnerability}</span></nav>
<header class="lesson-head">
<h1>${meta.title}</h1>
<p class="lesson-meta"><span>${meta.vulnerability}</span>${cweLink(meta.cwe)}${/^https:\/\//.test(meta.cheatsheet) ? html`<a href="${meta.cheatsheet}" rel="noopener noreferrer">OWASP cheat sheet</a>` : ""}</p>
</header>
<nav class="steps-nav" aria-label="Lesson steps"><ol class="steps">${stepLinks}</ol></nav>
<div class="lesson-body${showVictim ? " with-victim" : ""}">
<article class="deck" data-deck>
<h2 class="deck-title"><span class="deck-n">${step}</span>${current.name}</h2>
<div class="prose">
${renderMarkdown(current.markdown)}
</div>
${step === DIFF_STEP ? diffView(d.diff) : ""}
</article>
${showVictim
    ? html`<aside class="victim-panel" aria-label="Victim" data-current-mode="${mode}">
<div class="pane">
<div class="pane-head"><span class="pane-dot" aria-hidden="true"></span><h2 class="pane-title">Victim <span class="pane-sub">Nordvik ${label}</span></h2>
<div class="switch" data-switch role="group" aria-label="Mode">${switchLinks}</div></div>
<div class="victim-frame">${victim}</div>
</div>
<div class="pane pane-attacker">
<div class="pane-head"><span class="pane-dot pane-dot-attacker" aria-hidden="true"></span><h2 class="pane-title">Attacker <span class="pane-sub">Kali terminal</span></h2></div>
<div class="terminal-frame">${terminal}</div>
</div>
<section class="trace" aria-labelledby="trace-title"><h3 class="trace-title" id="trace-title">What the ${label} did</h3><ol class="trace-rows" data-trace data-variant="${meta.id}"></ol><p class="trace-empty" data-trace-empty>Nothing yet. Run the attack and the ${label}'s queries show up here.</p></section>
${resetControl(meta.id, label)}
</aside>`
    : ""}
</div>
<p class="keys" aria-hidden="true"><span><kbd class="lg-kbd">←</kbd><kbd class="lg-kbd">→</kbd> step</span>${showVictim ? html`<span><kbd class="lg-kbd">1</kbd><kbd class="lg-kbd">2</kbd><kbd class="lg-kbd">3</kbd> mode</span><span><kbd class="lg-kbd">R</kbd> reset</span>` : ""}<span><kbd class="lg-kbd">P</kbd> projector</span><span><kbd class="lg-kbd">H</kbd> hint</span><span><kbd class="lg-kbd">C</kbd> copy</span></p>
</section>`;
}
