// Fixed: the export checks the role on the server, from the server-side session's user, on the page
// and the CSV alike. menu.js leaves out the entries of other roles too, a nicety: the server check is
// the fix, because client code is public.
import type { ModeFactory } from "../index.ts";
import { EXPORT_ENTRY, exportRouter } from "./export.ts";

export const fixed: ModeFactory = (deps) =>
  exportRouter(deps, {
    allow: (_req, user) => user?.role === "admin",
    menu: [EXPORT_ENTRY],
    served: (menu, user) => menu.filter((e) => user !== undefined && e.roles.includes(user.role)),
  });
