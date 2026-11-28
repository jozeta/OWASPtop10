// Fixed: the order number is validated, bound as a parameter, and database errors are logged, never shown.
import type { ModeFactory } from "../index.ts";
import { trackRouter } from "./track.ts";
import type { Lookup } from "./track.ts";
import type { Order } from "../../views.ts";

const SQL = "SELECT id, placed_at, status, items, total_sek FROM orders WHERE id = ?";

const lookup: Lookup = async (db, order, deps) => {
  if (!/^\d{5}$/.test(order)) return { kind: "error", shown: "Order numbers have five digits." };
  const params = [Number(order) - 10000];
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail: `${SQL}\n-- params: ${JSON.stringify(params)}` });
  try {
    const [rows] = await db.execute(SQL, params);
    const first = (rows as Order[])[0];
    return first ? { kind: "found", order: first } : { kind: "none" };
  } catch (err) {
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `database error: ${(err as Error).message}` });
    return { kind: "error", shown: "Please try again.", generic: true };
  }
};

export const fixed: ModeFactory = (deps) => trackRouter(deps, lookup);
