import type { Router } from "express";
import type pg from "pg";
import type { Tracer } from "../../../../packages/trace/src/client.ts";
import type { Mode } from "../../../../packages/trace/src/types.ts";

export interface PortalDeps {
  /** The portal's own role: reads its tables, changes password hashes, keeps reset codes. */
  db: pg.Pool;
  trace: Tracer;
  variant: string;
  mode: Mode;
}
export type ModeFactory = (deps: PortalDeps) => Router;

/**
 * The portal's lesson variants. None ships yet: sqli-time-blind and sqli-stacked-rce are paused
 * (docs/backlog.md) and come back here with their lessons. The plain portal is mounted at /app.
 */
export const VARIANTS: Record<string, Partial<Record<Mode, ModeFactory>>> = {};
