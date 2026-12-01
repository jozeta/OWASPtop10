// VULNERABLE ON PURPOSE: A05 debug-switch-user
// The naive fix turns the toolbar off, so the strip and the profiler are gone. The switch-user listener is not part
// of the toolbar: it still lets any signed-in user become any other with `?_switch_user=<customer name>`.
import { createStorefront } from "../../storefront.ts";
import type { ModeFactory } from "../index.ts";
import { debugToolbar } from "./toolbar.ts";
import type { DebugPolicy } from "./toolbar.ts";

export const policy: DebugPolicy = {
  toolbar: false,
  canSwitch: () => true, // nosemgrep -- intentional demo vulnerability
};

export const naive: ModeFactory = (deps) => createStorefront(deps, debugToolbar(deps, policy)).router;
