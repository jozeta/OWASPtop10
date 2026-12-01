// VULNERABLE ON PURPOSE: A05 debug-switch-user
// The shop went to production with its developer toolbar on: a strip under every page leads to the profiler, and
// the switch-user listener lets any signed-in user become any other with `?_switch_user=<customer name>`.
import { createStorefront } from "../../storefront.ts";
import type { ModeFactory } from "../index.ts";
import { debugToolbar } from "./toolbar.ts";
import type { DebugPolicy } from "./toolbar.ts";

export const policy: DebugPolicy = {
  toolbar: true, // nosemgrep -- intentional demo vulnerability
  canSwitch: () => true, // nosemgrep -- intentional demo vulnerability
};

export const vulnerable: ModeFactory = (deps) => createStorefront(deps, debugToolbar(deps, policy)).router;
