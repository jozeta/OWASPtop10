// VULNERABLE ON PURPOSE: A03 sqli-time-blind
// "Block stacked queries": input with a semicolon is refused. The query is still concatenated, so a
// subquery inside the same statement can still sleep.
import type { ModeFactory } from "../index.ts";
import { forgotRouter } from "./forgot.ts";
import type { FindCustomer } from "./forgot.ts";

const find: FindCustomer = async (db, address, deps) => {
  if (address.includes(";")) {
    // Only traced: the page answers the same.
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: "stacked queries are blocked" });
    return undefined;
  }
  const sql = `SELECT id FROM customers WHERE email = '${address}'`; // nosemgrep -- intentional demo vulnerability
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail: sql });
  const { rows } = await db.query<{ id: number }>(sql); // nosemgrep -- intentional demo vulnerability
  return rows[0];
};

export const naive: ModeFactory = (deps) => forgotRouter(deps, find);
