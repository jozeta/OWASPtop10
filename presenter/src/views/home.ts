import { html } from "../html.ts";
import type { SafeHtml } from "../html.ts";
import type { CatalogEntry } from "../content/load.ts";

function card(c: CatalogEntry): SafeHtml {
  const icon = html`<span class="cat-icon icon-${c.icon}" aria-hidden="true"></span>`;
  if (!c.live) {
    return html`<li class="cat cat-soon">
${icon}<span class="cat-id">${c.id}</span>
<h2 class="cat-name">${c.name}</h2>
<p class="cat-summary">${c.summary}</p>
<p class="cat-meta"><span class="badge">Coming soon</span> <a href="${c.owaspUrl}" rel="noopener noreferrer" aria-label="Read about it on owasp.org: ${c.id} ${c.name}">Read about it on owasp.org</a></p>
</li>`;
  }
  const n = c.variants.length;
  return html`<li class="cat cat-live">
${icon}<span class="cat-id">${c.id}</span>
<h2 class="cat-name"><a class="cat-link" href="/c/${c.id}">${c.name}</a></h2>
<p class="cat-summary">${c.summary}</p>
<p class="cat-meta"><span class="badge badge-live">${n} ${n === 1 ? "variant" : "variants"}</span></p>
</li>`;
}

export function homeView(catalog: CatalogEntry[]): SafeHtml {
  return html`<section class="page home">
<div class="hero">
<div class="hero-text">
<h1>Break it. Explain it. Fix it.</h1>
<p class="lead">Live attacks on Nordvik, a made-up company whose systems are vulnerable on purpose, and the fixes that stop them. The ten categories of the OWASP Top 10 (2021).</p>
</div>
<img class="hero-art" src="/img/fjord-lines.svg" alt="" width="480" height="240">
</div>
<ol class="cats" aria-label="Categories">${catalog.map(card)}</ol>
</section>`;
}
