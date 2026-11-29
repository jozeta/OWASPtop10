import { html } from "../html.ts";
import type { SafeHtml } from "../html.ts";

// A five-pointed star on a 16-unit square; filled for the lesson's rating, an outline for the rest.
const STAR = html`<svg class="star-glyph" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M8 1.3l2.05 4.15 4.58.67-3.32 3.23.79 4.56L8 11.76l-4.1 2.15.79-4.56L1.37 6.12l4.58-.67z"/></svg>`;

export const SEVERITY_MAX = 5;

/**
 * How dangerous a lesson's exploitation is: five star slots, `severity` of them filled, one image for
 * assistive tech. `reasonShown` when the page prints the reason as text beside it: the label then
 * names only the rating, so a screen reader doesn't read the reason twice. The tooltip has both.
 */
export function severityStars(severity: number, reason: string, reasonShown = false): SafeHtml {
  const rating = `Severity ${severity} of ${SEVERITY_MAX}`;
  const slots = Array.from({ length: SEVERITY_MAX }, (_, i) => html`<span class="star${i < severity ? " star-on" : ""}">${STAR}</span>`);
  return html`<span class="severity" role="img" aria-label="${reasonShown ? rating : `${rating}: ${reason}`}" title="${rating}: ${reason}" data-severity="${severity}">${slots}</span>`;
}
