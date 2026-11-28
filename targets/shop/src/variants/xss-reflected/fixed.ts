// Fixed: each place gets the encoding its context needs. The heading is HTML-escaped by the `html`
// tag; the script is no script at all but a JSON data block the shop's own analytics.js reads (JSON
// escapes the quotes, and "<" becomes \u003c so the term can never close the block). A strict
// Content-Security-Policy backs both up.
import type { ModeFactory } from "../index.ts";
import { strictCsp } from "../../csp.ts";
import { Safe, html, presenterOrigin } from "../../views.ts";
import { reflectedRouter } from "./search.ts";

export const fixed: ModeFactory = (deps) =>
  reflectedRouter(
    deps,
    (q) => ({
      heading: html`Results for “${q}”`,
      script: new Safe(`<script type="application/json" id="search-data">${JSON.stringify({ term: q }).replace(/</g, "\\u003c")}</script>`),
    }),
    strictCsp(presenterOrigin),
  );
