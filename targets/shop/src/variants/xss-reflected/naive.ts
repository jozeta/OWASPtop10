// VULNERABLE ON PURPOSE: A03 xss-reflected
// The naive fix encodes "<" and ">" only. That closes the heading, but a double quote still ends
// the JavaScript string, so a term like `";…;//` runs as code in the inline script.
import type { ModeFactory } from "../index.ts";
import { Safe } from "../../views.ts";
import { reflectedRouter } from "./search.ts";

export const naive: ModeFactory = (deps) =>
  reflectedRouter(deps, (q) => {
    const enc = q.replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return {
      heading: new Safe(`Results for “${enc}”`), // nosemgrep -- intentional demo vulnerability
      script: new Safe(`<script>window.searchTerm = "${enc}";</script>`), // nosemgrep -- intentional demo vulnerability
    };
  });
