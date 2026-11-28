// VULNERABLE ON PURPOSE: A01 missing-function-check
// The customer export only checks that someone is signed in. The menu shows it to admins only, but
// menu.js, served to anyone who asks (My invoices loads it), lists it with its roles and filters it
// in the browser: any customer who reads the script opens the export and gets every customer's email
// address.
import type { ModeFactory } from "../index.ts";
import { EXPORT_ENTRY, exportRouter } from "./export.ts";

export const vulnerable: ModeFactory = (deps) =>
  exportRouter(deps, {
    allow: (_req, user) => !!user, // nosemgrep -- intentional demo vulnerability
    menu: [EXPORT_ENTRY],
    served: (menu) => menu,
  });
