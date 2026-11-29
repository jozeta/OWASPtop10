import { html } from "../html.ts";
import type { SafeHtml } from "../html.ts";
import { LABS } from "../catalog/labs.ts";
import type { Lab } from "../catalog/labs.ts";
import type { CatalogEntry } from "../content/load.ts";

function card(c: CatalogEntry): SafeHtml {
  const icon = html`<span class="cat-icon icon-${c.icon}" aria-hidden="true"></span>`;
  if (!c.live) {
    return html`<li class="cat cat-soon">
${icon}<span class="cat-id">${c.id}</span>
<h3 class="cat-name">${c.name}</h3>
<p class="cat-summary">${c.summary}</p>
<p class="cat-meta"><span class="badge">Coming soon</span> <a href="${c.owaspUrl}" rel="noopener noreferrer" aria-label="Read about it on owasp.org: ${c.id} ${c.name}">Read about it on owasp.org</a></p>
</li>`;
  }
  const n = c.variants.length;
  return html`<li class="cat cat-live">
${icon}<span class="cat-id">${c.id}</span>
<h3 class="cat-name"><a class="cat-link" href="/c/${c.id}">${c.name}</a></h3>
<p class="cat-summary">${c.summary}</p>
<p class="cat-meta"><span class="badge badge-live">${n} ${n === 1 ? "variant" : "variants"}</span></p>
</li>`;
}

function labSection(lab: Lab, catalog: CatalogEntry[]): SafeHtml {
  const entries = lab.categories.map((id) => catalog.find((c) => c.id === id)).filter((c): c is CatalogEntry => c !== undefined);
  const titleId = `lab-${lab.id}-title`;
  return html`<section class="lab" id="lab-${lab.id}" aria-labelledby="${titleId}">
<header class="lab-head"><h2 class="lab-title" id="${titleId}">${lab.title}</h2><p class="lab-edition">${lab.edition}</p><p class="lab-summary">${lab.summary}</p></header>
<ol class="cats" aria-label="${lab.title} categories">${entries.map(card)}</ol>
</section>`;
}

/** The home page: the app's hero, one section per lab, and a quiet note while there is only one lab. */
export function homeView(catalog: CatalogEntry[], labs: readonly Lab[] = LABS): SafeHtml {
  return html`<section class="page home">
<div class="hero">
<div class="hero-text">
<h1>Break it. Explain it. Fix it.</h1>
<p class="lead">Live attacks on Nordvik, a made-up company whose systems are vulnerable on purpose, explained at code level, and the fixes that stop them.</p>
</div>
<img class="hero-art" src="/img/fjord-lines.svg" alt="" width="480" height="240">
</div>
${labs.map((lab) => labSection(lab, catalog))}
${labs.length < 2 ? html`<div class="lg-state lg-state-empty more-labs" role="note"><p class="lg-state-text">More labs are on the way.</p></div>` : ""}
</section>`;
}
