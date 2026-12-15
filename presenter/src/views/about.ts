import { html } from "../html.ts";
import type { SafeHtml } from "../html.ts";
import { shortcutsToggle } from "./variant.ts";

export function aboutView(version: string): SafeHtml {
  return html`<section class="page page-narrow">
<h1>About</h1>
<p class="lead">The Broken Lab teaches secure coding with live attacks. Each lesson attacks a made-up company, Nordvik, whose systems are deliberately vulnerable, explains the flaw at code level, then shows the fix.</p>
<p>It has five labs. The OWASP Top 10 lab teaches the ten categories of the OWASP Top 10 (2021). The OWASP Top 10:2025 lab lists the same lessons under the 2025 categories, each lesson in one place, and adds two lessons on mishandled errors for A10:2025. The OWASP API Security Top 10 lab lists the attacks on Nordvik's APIs under the ten categories of the OWASP API Security Top 10 (2023). The OWASP Top 10 for LLM Applications lab covers the ten categories of the OWASP Top 10 for LLM Applications (2025), with attacks on Nordvik's assistants, which run on a small local language model. The OWASP Top 10 CI/CD Security Risks lab attacks Nordvik's own git server and build pipeline, with four lessons of its own, and lists the supply-chain lessons of the other labs under their CI/CD risk.</p>
<p>The vulnerable systems run only in local Docker containers, bound to this computer. Do not expose them to a network.</p>
<h2 id="shortcuts">Keyboard shortcuts</h2>
<p>The single-key shortcuts (R, P, H, C, G, N, W, 1, 2 and 3) can be turned off, for example for speech input; the arrow keys always work. This browser remembers the choice.</p>
<p class="shortcuts-switch">${shortcutsToggle()}</p>
<dl class="shortcuts">
<dt><kbd class="lg-kbd">←</kbd> <kbd class="lg-kbd">→</kbd></dt><dd>Previous or next step</dd>
<dt><kbd class="lg-kbd">1</kbd> <kbd class="lg-kbd">2</kbd> <kbd class="lg-kbd">3</kbd></dt><dd>Vulnerable, naive fix or fixed</dd>
<dt><kbd class="lg-kbd">R</kbd></dt><dd>Reset the lab (asks first)</dd>
<dt><kbd class="lg-kbd">P</kbd></dt><dd>Projector mode: larger type</dd>
<dt><kbd class="lg-kbd">H</kbd></dt><dd>Show the payload hint for this step</dd>
<dt><kbd class="lg-kbd">C</kbd></dt><dd>Copy the current command</dd>
<dt><kbd class="lg-kbd">G</kbd></dt><dd>Open the guided presentation (from any step of a lesson)</dd>
<dt><kbd class="lg-kbd">N</kbd></dt><dd>Next lesson of the talk (with a talk started on the Agenda page)</dd>
<dt><kbd class="lg-kbd">Shift</kbd> <kbd class="lg-kbd">N</kbd></dt><dd>Previous lesson of the talk</dd>
<dt><kbd class="lg-kbd">W</kbd></dt><dd>Open the presenter window: notes, the next step and the clock on a second screen</dd>
<dt><kbd class="lg-kbd">←</kbd> <kbd class="lg-kbd">→</kbd></dt><dd>Guided presentation: previous or next step (while it is open)</dd>
<dt><kbd class="lg-kbd">Space</kbd></dt><dd>Guided presentation: next step (single-key shortcuts on)</dd>
<dt><kbd class="lg-kbd">Shift</kbd> <kbd class="lg-kbd">R</kbd></dt><dd>Guided presentation: Reset and replay to here (single-key shortcuts on)</dd>
<dt><kbd class="lg-kbd">Esc</kbd></dt><dd>Close the guided presentation</dd>
</dl>
<p>Version ${version}.</p>
</section>`;
}
