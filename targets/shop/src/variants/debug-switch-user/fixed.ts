// Fixed: no debug tools in production. The toolbar is off, and so is switch user: `_switch_user` means nothing
// here, so it answers the shop's 404 for anyone, admins included, and no GET can change who is signed in.
import { createStorefront } from "../../storefront.ts";
import type { ModeFactory } from "../index.ts";
import { debugToolbar } from "./toolbar.ts";
import type { DebugPolicy } from "./toolbar.ts";

export const policy: DebugPolicy = {
  toolbar: false,
  canSwitch: false,
};

export const fixed: ModeFactory = (deps) => createStorefront(deps, debugToolbar(deps, policy)).router;
