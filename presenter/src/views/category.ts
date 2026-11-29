import { html } from "../html.ts";
import type { SafeHtml } from "../html.ts";
import type { CatalogEntry } from "../content/load.ts";
import { severityStars } from "./severity.ts";

export function categoryView(c: CatalogEntry): SafeHtml {
  const body = c.live
    ? html`<ul class="variants">${c.variants.map(
        (v) => html`<li class="variant-row">
<h2><a class="variant-link" href="/v/${v.meta.id}">${v.meta.title}</a></h2>
<p>${v.meta.vulnerability}</p>
<span class="variant-cwe">${v.meta.cwe}</span>
${severityStars(v.meta.severity, v.meta.severityReason)}
</li>`,
      )}</ul>`
    : html`<p class="soon-note"><span class="badge">Coming soon</span> No lessons for this category yet.</p>`;
  return html`<section class="page category">
<nav class="crumbs" aria-label="Breadcrumb"><a href="/">All categories</a></nav>
<header class="category-head">
<span class="cat-icon cat-icon-lg icon-${c.icon}" aria-hidden="true"></span>
<div>
<p class="category-id">${c.id}</p>
<h1>${c.name}</h1>
</div>
</header>
<p class="lead">${c.summary}</p>
<p><a class="owasp-link" href="${c.owaspUrl}" rel="noopener noreferrer" aria-label="Read about it on owasp.org: ${c.id} ${c.name}">Read about it on owasp.org</a></p>
${body}
</section>`;
}
