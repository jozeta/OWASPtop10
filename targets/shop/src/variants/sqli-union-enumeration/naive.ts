// VULNERABLE ON PURPOSE: A03 sqli-union-enumeration
// A filter that strips "union select" (once, any case, one whitespace run). An inline comment
// between the words ("UNION/**/SELECT") gets past it, and the query is still built by concatenation.
import type { ModeFactory } from "../index.ts";
import { searchRouter } from "./search.ts";
import type { Row, Search } from "./search.ts";

const search: Search = async (db, q, deps) => {
  const cleaned = q.replace(/union\s+select/gi, "");
  const sql = `SELECT name, price_sek, description FROM products WHERE name LIKE '%${cleaned}%' ORDER BY name`; // nosemgrep -- intentional demo vulnerability
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail: sql });
  try {
    const [rows] = await db.query(sql); // nosemgrep -- intentional demo vulnerability
    return rows as Row[];
  } catch (err) {
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `database error: ${(err as Error).message}` });
    return "error";
  }
};

export const naive: ModeFactory = (deps) => searchRouter(deps, search);
