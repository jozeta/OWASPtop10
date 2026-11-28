// VULNERABLE ON PURPOSE: A03 sqli-sqlmap
// The category id from the URL is pasted into the SQL text, as a bare number (no quotes to break
// out of). A scanner such as sqlmap finds it from the URL alone and reads the whole database.
import type { ModeFactory } from "../index.ts";
import { productsRouter } from "./products.ts";
import type { ByCategory, Product } from "./products.ts";

export const byCategory: ByCategory = async (db, category, deps) => {
  const sql = `SELECT name, price_sek, description FROM products WHERE category_id = ${category} ORDER BY name`; // nosemgrep -- intentional demo vulnerability
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail: sql });
  try {
    const [rows] = await db.query(sql); // nosemgrep -- intentional demo vulnerability
    return rows as Product[];
  } catch (err) {
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `database error: ${(err as Error).message}` });
    return "error";
  }
};

export const vulnerable: ModeFactory = (deps) => productsRouter(deps, byCategory);
