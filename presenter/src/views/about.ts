import { html } from "../html.ts";
import type { SafeHtml } from "../html.ts";

export function aboutView(version: string): SafeHtml {
  return html`<section class="page">
<h1>About</h1>
<p>A teaching lab for the OWASP Top 10 (2021). Each lesson attacks a made-up company, Nordvik, whose systems are deliberately vulnerable, then shows the fix.</p>
<p>The vulnerable systems run only in local Docker containers, bound to this computer. Do not expose them to a network.</p>
<p>Version ${version}.</p>
</section>`;
}
