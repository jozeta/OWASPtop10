// Fixed: the search text is bound as a parameter, so it is only ever text to look for.
import type { ModeFactory } from "../index.ts";
import { searchRouter } from "./search.ts";
import type { Row, Search } from "./search.ts";

const SQL = "SELECT name, price_sek, description FROM products WHERE name LIKE CONCAT('%', ?, '%') ORDER BY name";

const search: Search = async (db, q, deps) => {
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail: `${SQL}\n-- params: ${JSON.stringify([q])}` });
  try {
    const [rows] = await db.execute(SQL, [q]);
    return rows as Row[];
  } catch (err) {
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `database error: ${(err as Error).message}` });
    return "error";
  }
};

export const fixed: ModeFactory = (deps) => searchRouter(deps, search);
