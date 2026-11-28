// VULNERABLE ON PURPOSE: A03 xss-reflected
// The search term is written into the page unencoded, twice: as the heading's HTML and inside a
// JavaScript string, so a tag or a quote in the term becomes markup or code.
import type { ModeFactory } from "../index.ts";
import { Safe } from "../../views.ts";
import { reflectedRouter } from "./search.ts";

export const vulnerable: ModeFactory = (deps) =>
  reflectedRouter(deps, (q) => ({
    heading: new Safe(`Results for “${q}”`), // nosemgrep -- intentional demo vulnerability
    script: new Safe(`<script>window.searchTerm = "${q}";</script>`), // nosemgrep -- intentional demo vulnerability
  }));
