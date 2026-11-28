// Fixed: the admin API's route checks the role itself, after the session, from the server-side
// session's user. Whatever path or case reaches the route, a customer is refused (deny by default).
import type { ModeFactory } from "../index.ts";
import { officeRouter, requireAdmin, requireSignedIn } from "./office.ts";

export const fixed: ModeFactory = (deps) =>
  officeRouter(deps, {
    api: [requireSignedIn, requireAdmin],
  });
