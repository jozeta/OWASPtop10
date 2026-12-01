// Fixed: the toolbar is off, and only an admin may switch to another user (support's "see what the customer
// sees"); everyone else gets a 403.
import { createStorefront } from "../../storefront.ts";
import type { ModeFactory } from "../index.ts";
import { debugToolbar } from "./toolbar.ts";
import type { DebugPolicy } from "./toolbar.ts";

export const policy: DebugPolicy = {
  toolbar: false,
  canSwitch: (actor) => actor.role === "admin",
};

export const fixed: ModeFactory = (deps) => createStorefront(deps, debugToolbar(deps, policy)).router;
