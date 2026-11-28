// VULNERABLE ON PURPOSE: A01 forced-browsing
// Finance's monthly customer reports are served to anyone who asks: no page links to them, and that
// is the only protection. The folder lists its files, so one wordlist hit on `reports/` names them all.
import type { ModeFactory } from "../index.ts";
import { reportsRouter } from "./reports.ts";

export const vulnerable: ModeFactory = (deps) =>
  reportsRouter(deps, {
    listing: true, // nosemgrep -- intentional demo vulnerability
    allow: () => true, // nosemgrep -- intentional demo vulnerability
  });
