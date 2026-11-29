// VULNERABLE ON PURPOSE: A03 sqli-union-enumeration
// The search text is pasted into the SQL text. The page prints every row the query returns, so an
// injected UNION SELECT adds any other table's rows to the product list.
import type { ModeFactory } from "../index.ts";
import { searchRouter } from "./search.ts";
import type { Row, Search } from "./search.ts";

export const search: Search = async (db, q, deps) => {
  const sql = `SELECT name, price_sek, description FROM products WHERE name LIKE '%${q}%' ORDER BY name`; // nosemgrep -- intentional demo vulnerability
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail: sql });
  try {
    const [rows] = await db.query(sql); // nosemgrep -- intentional demo vulnerability
    return rows as Row[];
  } catch (err) {
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `database error: ${(err as Error).message}` });
    return "error";
  }
};

export const vulnerable: ModeFactory = (deps) => searchRouter(deps, search);
