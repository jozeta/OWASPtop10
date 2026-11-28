import type { Router } from "express";
import type pg from "pg";
import type { Tracer } from "../../../../packages/trace/src/client.ts";
import type { Mode } from "../../../../packages/trace/src/types.ts";
import { createPortal } from "../account.ts";
import { fixed as timeFixed } from "./sqli-time-blind/fixed.ts";
import { naive as timeNaive } from "./sqli-time-blind/naive.ts";
import { vulnerable as timeVulnerable } from "./sqli-time-blind/vulnerable.ts";

export interface PortalDeps {
  /** The portal's own role: reads its tables, changes password hashes, keeps reset codes. */
  db: pg.Pool;
  /** The Postgres superuser, for the reports feature (stacked queries reach a shell through it). */
  reports: pg.Pool;
  trace: Tracer;
  variant: string;
  mode: Mode;
}
export type ModeFactory = (deps: PortalDeps) => Router;

/** The plain portal, until a lesson supplies its own feature routes. */
const plain: ModeFactory = (deps) => createPortal(deps).router;

export const VARIANTS: Record<string, Partial<Record<Mode, ModeFactory>>> = {
  "sqli-time-blind": { vulnerable: timeVulnerable, naive: timeNaive, fixed: timeFixed },
  "sqli-stacked-rce": { vulnerable: plain, naive: plain, fixed: plain },
};
