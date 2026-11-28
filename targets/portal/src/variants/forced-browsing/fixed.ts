// Fixed: every report checks the role on the server, from the server-side session's user. Anyone else
// gets the portal's ordinary 404 page, as for a file that isn't there, and the folder lists nothing.
import type { ModeFactory } from "../index.ts";
import { reportsRouter } from "./reports.ts";

export const fixed: ModeFactory = (deps) =>
  reportsRouter(deps, {
    listing: false,
    allow: (user) => user?.role === "admin",
  });
