import type { Router } from "express";
import type { Pool } from "mysql2/promise";
import type { Tracer } from "../../../../packages/trace/src/client.ts";
import type { Mode } from "../../../../packages/trace/src/types.ts";
import { fixed as sqliFixed } from "./sqli-auth-bypass/fixed.ts";
import { naive as sqliNaive } from "./sqli-auth-bypass/naive.ts";
import { vulnerable as sqliVulnerable } from "./sqli-auth-bypass/vulnerable.ts";

export interface ShopDeps {
  db: Pool;
  trace: Tracer;
  variant: string;
  mode: Mode;
}
export type ModeFactory = (deps: ShopDeps) => Router;

export const VARIANTS: Record<string, Partial<Record<Mode, ModeFactory>>> = {
  "sqli-auth-bypass": { vulnerable: sqliVulnerable, naive: sqliNaive, fixed: sqliFixed },
};
