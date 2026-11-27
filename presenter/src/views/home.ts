import { html } from "../html.ts";
import type { SafeHtml } from "../html.ts";
import type { CatalogEntry } from "../content/load.ts";

function card(c: CatalogEntry): SafeHtml {
  if (!c.live) {
    return html`<li class="card card-soon">
<span class="card-id">${c.id}</span>
<h2>${c.name}</h2>
<p>${c.summary}</p>
<p><span class="badge">Coming soon</span> <a href="${c.owaspUrl}" rel="noopener noreferrer">Read about it on owasp.org</a></p>
</li>`;
  }
  const n = c.variants.length;
  return html`<li class="card">
<span class="card-id">${c.id}</span>
<h2><a href="/c/${c.id}">${c.name}</a></h2>
<p>${c.summary}</p>
<p><span class="badge badge-live">${n} ${n === 1 ? "variant" : "variants"}</span></p>
</li>`;
}

export function homeView(catalog: CatalogEntry[]): SafeHtml {
  return html`<section class="page">
<h1>OWASP Top 10 (2021)</h1>
<p>Live attacks on a deliberately vulnerable company, and the fixes that stop them. Pick a category.</p>
<ul class="cards">${catalog.map(card)}</ul>
</section>`;
}
