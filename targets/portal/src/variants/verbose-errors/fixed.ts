// Fixed: every error answer, the page's and the API's, is generic: "Something went wrong" and a reference. The
// details (the error, the request, the stack) go to the server's log under that reference, for the people who run it.
import type { ModeFactory } from "../index.ts";
import { searchRouter } from "./search.ts";

export const fixed: ModeFactory = (deps) =>
  searchRouter(deps, {
    page: "generic",
    api: "generic",
  });
