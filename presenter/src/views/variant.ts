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
  /** null when the source files could not be read (only used on the Fix step) */
  diff: DiffLine[] | null;
}

const DIFF_STEP = 4;

function href(id: string, step: number, mode: Mode): string {
  return `/v/${id}?step=${step}&mode=${mode}`;
}

function notRunning(label: string, service: string): SafeHtml {
  return html`<div class="victim-down" role="status">
<p>The ${label} isn't running.</p>
<p>Start it from the project folder:</p>
<figure class="cmd" data-where="host"><pre><code>docker compose up -d ${service}</code></pre><figcaption><button type="button" data-copy>Copy</button></figcaption></figure>
</div>`;
}

function diffView(diff: DiffLine[] | null): SafeHtml {
  if (diff === null) return html`<p class="muted">The source isn't available to compare.</p>`;
  return html`<pre class="diff" aria-label="Vulnerable code compared with fixed code"><code>${diff.map(
    (l) => html`<span class="diff-line ${l.type}">${l.text}</span>
`,
  )}</code></pre>`;
}

export function variantView(d: VariantViewData): SafeHtml {
  const { variant, step, mode } = d;
  const meta = variant.meta;
  const current = variant.steps[step - 1]!;
  const service = d.config.services.find((s) => s.name === meta.target);
  const label = service?.label ?? meta.target;
  const showVictim = step >= 2 && step <= 4;

  const stepLinks = variant.steps.map(
    (s, i) => html`<li><a data-step="${i + 1}" href="${href(meta.id, i + 1, mode)}"${i + 1 === step ? raw(' aria-current="step"') : ""}>${i + 1}. ${s.name}</a></li>`,
  );
  const switchLinks = meta.modes.map(
    (m) => html`<a data-mode="${m}" href="${href(meta.id, step, m)}"${m === mode ? raw(' aria-current="true"') : ""}>${m}</a>`,
  );
  const victim = d.running
    ? html`<iframe data-victim data-variant="${meta.id}" data-entry="${meta.entry}" data-origin="${d.config.origins[meta.target]}" src="${victimUrl(d.config.origins[meta.target], meta.id, mode, meta.entry)}" title="The ${label}, in ${mode} mode" referrerpolicy="no-referrer"></iframe>`
    : notRunning(label, meta.target);

  return html`<section class="page lesson">
<p><a href="/c/${meta.category}">${d.category.id} ${d.category.name}</a></p>
<h1>${meta.title}</h1>
<p class="muted">${meta.vulnerability} · ${meta.cwe}</p>
<nav aria-label="Lesson steps"><ol class="steps">${stepLinks}</ol></nav>
<div class="lesson-body">
<article data-deck>
<h2>${current.name}</h2>
${renderMarkdown(current.markdown)}
${step === DIFF_STEP ? diffView(d.diff) : ""}
</article>
${showVictim
    ? html`<aside class="victim-panel">
<div data-switch role="group" aria-label="Mode">${switchLinks}</div>
${victim}
<section class="trace" aria-label="What the ${label} did"><h3>Trace</h3><ol data-trace data-variant="${meta.id}"></ol></section>
<button type="button" data-reset>Reset the lab</button>
</aside>`
    : ""}
</div>
</section>`;
}
