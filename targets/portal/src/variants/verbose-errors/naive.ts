// VULNERABLE ON PURPOSE: A05 verbose-errors
// The naive fix switches the HTML error page to production. The JSON API keeps its own error handler, copied from a
// tutorial, which still prints everything: the results page's "Download as JSON" link leads straight to it.
import type { ModeFactory } from "../index.ts";
import { searchRouter } from "./search.ts";

export const naive: ModeFactory = (deps) =>
  searchRouter(deps, {
    page: "generic",
    api: "detailed", // nosemgrep -- intentional demo vulnerability
  });
