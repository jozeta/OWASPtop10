// VULNERABLE ON PURPOSE: A03 sqli-time-blind
// The address is pasted into the SQL text, and the query runs with no values, so Postgres's simple
// protocol accepts stacked statements. The page never changes; only how long it takes does.
import type { ModeFactory } from "../index.ts";
import { forgotRouter } from "./forgot.ts";
import type { FindCustomer } from "./forgot.ts";

const find: FindCustomer = async (db, address, deps) => {
  const sql = `SELECT id FROM customers WHERE email = '${address}'`; // nosemgrep -- intentional demo vulnerability
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail: sql });
  // A stacked statement makes the result a list of results, so `rows` is undefined and this throws:
  // the caller catches it and answers the same page.
  const { rows } = await db.query<{ id: number }>(sql); // nosemgrep -- intentional demo vulnerability
  return rows[0];
};

export const vulnerable: ModeFactory = (deps) => forgotRouter(deps, find);
