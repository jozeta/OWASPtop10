// VULNERABLE ON PURPOSE: A01 missing-function-check
// The naive fix guards the export with a secret `key` parameter. The menu's link needs the key, so it
// is in menu.js, which every signed-in customer is served: the key is as public as the route.
import type { ModeFactory } from "../index.ts";
import { EXPORT_ENTRY, exportRouter } from "./export.ts";

const EXPORT_KEY = "nv-export-2021"; // secret-scan:allow

export const naive: ModeFactory = (deps) =>
  exportRouter(deps, {
    allow: (req, user) => !!user && req.query["key"] === EXPORT_KEY, // nosemgrep -- intentional demo vulnerability
    menu: [{ ...EXPORT_ENTRY, href: `${EXPORT_ENTRY.href}?key=${EXPORT_KEY}` }], // nosemgrep -- intentional demo vulnerability
    served: (menu) => menu,
  });
