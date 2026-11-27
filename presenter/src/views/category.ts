import { html } from "../html.ts";
import type { SafeHtml } from "../html.ts";
import type { CatalogEntry } from "../content/load.ts";

export function categoryView(c: CatalogEntry): SafeHtml {
  const body = c.live
    ? html`<ul class="cards">${c.variants.map(
        (v) => html`<li class="card">
<span class="card-id">${v.meta.cwe}</span>
<h2><a href="/v/${v.meta.id}">${v.meta.title}</a></h2>
<p>${v.meta.vulnerability}</p>
</li>`,
      )}</ul>`
    : html`<p><span class="badge">Coming soon</span> No lessons for this category yet.</p>`;
  return html`<section class="page">
<p><a href="/">All categories</a></p>
<h1>${c.id} ${c.name}</h1>
<p>${c.summary}</p>
<p><a href="${c.owaspUrl}" rel="noopener noreferrer">Read about it on owasp.org</a></p>
${body}
</section>`;
}
