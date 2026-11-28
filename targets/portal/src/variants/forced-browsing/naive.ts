// VULNERABLE ON PURPOSE: A01 forced-browsing
// The naive fix turns the folder's listing off. The reports are still served to anyone, and their
// names follow the month, so a wordlist of months finds every one.
import type { ModeFactory } from "../index.ts";
import { reportsRouter } from "./reports.ts";

export const naive: ModeFactory = (deps) =>
  reportsRouter(deps, {
    listing: false,
    allow: () => true, // nosemgrep -- intentional demo vulnerability
  });
