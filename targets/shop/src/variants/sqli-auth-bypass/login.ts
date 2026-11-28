import type { Router } from "express";
import { createStorefront } from "../../storefront.ts";
import type { Authenticate } from "../../storefront.ts";
import type { ShopDeps } from "../index.ts";

export type { Authenticate, LoginAttempt, LoginResult } from "../../storefront.ts";

/** This variant's modes differ only in `authenticate`; everything else is the shared storefront. */
export function loginRouter(deps: ShopDeps, authenticate: Authenticate): Router {
  return createStorefront(deps, { authenticate }).router;
}
