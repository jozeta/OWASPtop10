// VULNERABLE ON PURPOSE: A03 sqli-boolean-blind
// "Escape the quotes" by hand: every ' becomes \'. A backslash in the input turns \' into \\', the
// escaped backslash ends the string, and the quote is SQL again. The query is still concatenated.
import type { ModeFactory } from "../index.ts";
import { registerRouter } from "./register.ts";
import type { Taken } from "./register.ts";

const taken: Taken = async (db, name, deps) => {
  const escaped = name.replace(/'/g, "\\'");
  const sql = `SELECT 1 FROM users WHERE username = '${escaped}'`; // nosemgrep -- intentional demo vulnerability
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail: sql });
  try {
    const [rows] = await db.query(sql); // nosemgrep -- intentional demo vulnerability
    return (rows as unknown[]).length > 0;
  } catch (err) {
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `database error: ${(err as Error).message}` });
    return false;
  }
};

export const naive: ModeFactory = (deps) => registerRouter(deps, taken);
