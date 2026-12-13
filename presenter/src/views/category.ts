import { html } from "../html.ts";
import type { SafeHtml } from "../html.ts";
import type { Lab } from "../catalog/labs.ts";
import type { CatalogEntry } from "../content/load.ts";
import { severityStars } from "./severity.ts";

/** A category's page: its lessons, under a crumb back to its lab's section of the home page. */
export function categoryView(c: CatalogEntry, lab: Lab): SafeHtml {
  const body = c.live
    ? html`<ul class="variants">${c.shown.map(
        (v) => html`<li class="variant-row">
<h2><a class="variant-link" href="/v/${v.meta.id}">${v.meta.title}</a></h2>
<p>${v.meta.vulnerability}</p>
<span class="variant-cwe">${v.meta.cwe}</span>
${severityStars(v.meta.severity, v.meta.severityReason)}
</li>`,
      )}</ul>`
    : html`<p class="soon-note"><span class="badge">Coming soon</span> No lessons for this category yet.</p>`;
  return html`<section class="page category">
<nav class="crumbs" aria-label="Breadcrumb"><a href="/#lab-${lab.id}">${lab.title}</a></nav>
<header class="category-head">
<span class="cat-icon cat-icon-lg icon-${c.icon}" aria-hidden="true"></span>
<div>
<p class="category-id">${c.label}</p>
<h1>${c.name}</h1>
</div>
</header>
<p class="lead">${c.summary}</p>
<p><a class="owasp-link" href="${c.infoUrl}" rel="noopener noreferrer" aria-label="${lab.infoLinkLabel}: ${c.label} ${c.name}">${lab.infoLinkLabel}</a></p>
${body}
</section>`;
}
