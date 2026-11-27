import { html } from "../html.ts";
import type { SafeHtml } from "../html.ts";

export function aboutView(version: string): SafeHtml {
  return html`<section class="page page-narrow">
<h1>About</h1>
<p class="lead">A teaching lab for the OWASP Top 10 (2021). Each lesson attacks a made-up company, Nordvik, whose systems are deliberately vulnerable, then shows the fix.</p>
<p>The vulnerable systems run only in local Docker containers, bound to this computer. Do not expose them to a network.</p>
<h2>Keyboard shortcuts</h2>
<dl class="shortcuts">
<dt><kbd class="lg-kbd">←</kbd> <kbd class="lg-kbd">→</kbd></dt><dd>Previous or next step</dd>
<dt><kbd class="lg-kbd">1</kbd> <kbd class="lg-kbd">2</kbd> <kbd class="lg-kbd">3</kbd></dt><dd>Vulnerable, naive fix or fixed</dd>
<dt><kbd class="lg-kbd">R</kbd></dt><dd>Reset the lab (asks first)</dd>
<dt><kbd class="lg-kbd">P</kbd></dt><dd>Projector mode: larger type</dd>
<dt><kbd class="lg-kbd">H</kbd></dt><dd>Show the payload hint for this step</dd>
<dt><kbd class="lg-kbd">C</kbd></dt><dd>Copy the current command</dd>
</dl>
<p>Version ${version}.</p>
</section>`;
}
