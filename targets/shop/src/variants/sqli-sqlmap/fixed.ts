// Fixed: the category must be a small whole number, and it is bound as a parameter.
import type { ModeFactory } from "../index.ts";
import { productsRouter } from "./products.ts";
import type { ByCategory, Product } from "./products.ts";

const SQL = "SELECT name, price_sek, description FROM products WHERE category_id = ? ORDER BY name";

const byCategory: ByCategory = async (db, category, deps) => {
  if (!/^\d{1,3}$/.test(category)) {
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `invalid category refused: ${JSON.stringify(category.slice(0, 80))}` });
    return "invalid";
  }
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail: `${SQL}\n-- params: ${JSON.stringify([Number(category)])}` });
  try {
    const [rows] = await db.execute(SQL, [Number(category)]);
    return rows as Product[];
  } catch (err) {
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `database error: ${(err as Error).message}` });
    return "error";
  }
};

export const fixed: ModeFactory = (deps) => productsRouter(deps, byCategory);
