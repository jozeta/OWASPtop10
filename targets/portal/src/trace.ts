// What the portal tells the presenter's trace: the exact SQL a mode runs, and database errors.
import type { Tracer } from "../../../packages/trace/src/client.ts";
import type { Mode } from "../../../packages/trace/src/types.ts";

export interface TraceContext {
  trace: Tracer;
  variant: string;
  mode: Mode;
}

/** A `sql` event: the query text, and for bound parameters a `-- params: <json>` line after it. */
export function traceSql(ctx: TraceContext, sql: string, params?: unknown[]): void {
  ctx.trace({ variant: ctx.variant, mode: ctx.mode, kind: "sql", detail: params ? `${sql}\n-- params: ${JSON.stringify(params)}` : sql });
}

/** A `note` event with the database's error message. */
export function traceDbError(ctx: TraceContext, err: unknown): void {
  ctx.trace({ variant: ctx.variant, mode: ctx.mode, kind: "note", detail: `database error: ${err instanceof Error ? err.message : String(err)}` });
}
