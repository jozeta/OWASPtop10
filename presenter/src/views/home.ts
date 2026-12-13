import { html } from "../html.ts";
import type { SafeHtml } from "../html.ts";
import { LABS } from "../catalog/labs.ts";
import type { Lab } from "../catalog/labs.ts";
import type { CatalogEntry } from "../content/load.ts";

function card(c: CatalogEntry, lab: Lab): SafeHtml {
  const icon = html`<span class="cat-icon icon-${c.icon}" aria-hidden="true"></span>`;
  if (!c.live) {
    return html`<li class="cat cat-soon">
${icon}<span class="cat-id">${c.label}</span>
<h3 class="cat-name">${c.name}</h3>
<p class="cat-summary">${c.summary}</p>
<p class="cat-meta"><span class="badge">Coming soon</span> <a href="${c.infoUrl}" rel="noopener noreferrer" aria-label="${lab.infoLinkLabel}: ${c.label} ${c.name}">${lab.infoLinkLabel}</a></p>
</li>`;
  }
  const n = c.shown.length;
  return html`<li class="cat cat-live">
${icon}<span class="cat-id">${c.label}</span>
<h3 class="cat-name"><a class="cat-link" href="/c/${c.id}">${c.name}</a></h3>
<p class="cat-summary">${c.summary}</p>
<p class="cat-meta"><span class="badge badge-live">${n} ${n === 1 ? "variant" : "variants"}</span></p>
</li>`;
}

function labSection(lab: Lab, entries: CatalogEntry[]): SafeHtml {
  const titleId = `lab-${lab.id}-title`;
  return html`<section class="lab" id="lab-${lab.id}" aria-labelledby="${titleId}">
<header class="lab-head"><h2 class="lab-title" id="${titleId}">${lab.title}</h2><p class="lab-edition">${lab.edition}</p><p class="lab-summary">${lab.summary}</p></header>
<ol class="cats" aria-label="${lab.title} categories">${entries.map((c) => card(c, lab))}</ol>
</section>`;
}

/** The home page: the app's hero and one section per lab that has entries in the catalog. */
export function homeView(catalog: CatalogEntry[], labs: readonly Lab[] = LABS): SafeHtml {
  const sections = labs.map((lab) => ({ lab, entries: catalog.filter((c) => c.labId === lab.id) })).filter((s) => s.entries.length > 0);
  return html`<section class="page home">
<div class="hero">
<div class="hero-text">
<h1>Break it. Explain it. Fix it.</h1>
<p class="lead">Live attacks on Nordvik, a made-up company whose systems are vulnerable on purpose, explained at code level, and the fixes that stop them.</p>
</div>
<img class="hero-art" src="/img/fjord-lines.svg" alt="" width="480" height="240">
</div>
${sections.map((s) => labSection(s.lab, s.entries))}
</section>`;
}
