// VULNERABLE ON PURPOSE: A03 sqli-boolean-blind
// The username is pasted into the SQL text. The page shows only "taken" or "available" (and a
// database error counts as available), but that one bit answers any true/false question.
import type { ModeFactory } from "../index.ts";
import { registerRouter } from "./register.ts";
import type { Taken } from "./register.ts";

const taken: Taken = async (db, name, deps) => {
  const sql = `SELECT 1 FROM users WHERE username = '${name}'`; // nosemgrep -- intentional demo vulnerability
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail: sql });
  try {
    const [rows] = await db.query(sql); // nosemgrep -- intentional demo vulnerability
    return (rows as unknown[]).length > 0;
  } catch (err) {
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `database error: ${(err as Error).message}` });
    return false;
  }
};

export const vulnerable: ModeFactory = (deps) => registerRouter(deps, taken);
