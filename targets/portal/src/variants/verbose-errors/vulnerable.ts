// VULNERABLE ON PURPOSE: A05 verbose-errors
// The portal runs with the development error page: a failed search prints the error, the SQL, the stack, the request
// and the app's settings, the reporting database's URL and password among them. The JSON API's handler does the same.
import type { ModeFactory } from "../index.ts";
import { searchRouter } from "./search.ts";

export const vulnerable: ModeFactory = (deps) =>
  searchRouter(deps, {
    page: "detailed", // nosemgrep -- intentional demo vulnerability
    api: "detailed", // nosemgrep -- intentional demo vulnerability
  });
