// VULNERABLE ON PURPOSE: A01 mass-assignment
// The profile API hands the whole JSON body to a generic helper that writes every key that looks like
// a column name. `role` is a column of customers: `{"role":"admin"}` makes any customer an admin.
import { traceDbError, traceSql } from "../../trace.ts";
import type { ModeFactory, PortalDeps } from "../index.ts";
import { PROFILE_MESSAGES, profileRouter } from "./profile.ts";

/** A key that looks like a column name; anything else is refused before any SQL is built. */
const COLUMN = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;

/** Writes each of `fields` to the column of the same name, for one customer. */
export async function updateColumns(deps: PortalDeps, id: number, fields: Record<string, unknown>): Promise<{ ok: true } | { status: number; error: string }> {
  const keys = Object.keys(fields);
  if (keys.length === 0 || !keys.every((k) => COLUMN.test(k))) return { status: 400, error: PROFILE_MESSAGES.failed };
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [key, value] of Object.entries(fields)) {
    params.push(value);
    sets.push(`${key} = $${params.length}`); // nosemgrep -- intentional demo vulnerability
  }
  params.push(id);
  const sql = `UPDATE customers SET ${sets.join(", ")} WHERE id = $${params.length}`;
  traceSql(deps, sql, params);
  try {
    await deps.db.query(sql, params); // nosemgrep -- intentional demo vulnerability
    return { ok: true };
  } catch (err) {
    traceDbError(deps, err);
    return { status: 400, error: PROFILE_MESSAGES.failed };
  }
}

export const vulnerable: ModeFactory = (deps) => profileRouter(deps, (d, user, body) => updateColumns(d, user.id, body)); // nosemgrep -- intentional demo vulnerability
