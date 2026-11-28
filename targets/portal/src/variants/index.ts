import type { Router } from "express";
import type pg from "pg";
import type { Tracer } from "../../../../packages/trace/src/client.ts";
import type { Mode } from "../../../../packages/trace/src/types.ts";
import { createPortal } from "../account.ts";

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
  "sqli-time-blind": { vulnerable: plain, naive: plain, fixed: plain },
  "sqli-stacked-rce": { vulnerable: plain, naive: plain, fixed: plain },
};
