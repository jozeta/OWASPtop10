// Fixed: no session until every factor is done. The password step keeps a separate pending record
// (its own cookie, which only the code page reads) and the session starts with the right code; the
// portal's default gate admits only a session with no step pending, on every page at once. And the
// code keeps its limits: at most three codes per customer in 15 minutes.
import type { ModeFactory } from "../index.ts";
import { twoStepRouter } from "./two-step.ts";

export const fixed: ModeFactory = (deps) =>
  twoStepRouter(deps, {
    pending: false,
    gate: undefined,
    capCodes: true,
  });
