// VULNERABLE ON PURPOSE: A03 sqli-error-based
// A blocklist for the word "extractvalue". UpdateXML() (and other error functions) do the same job,
// and the query underneath is still built by string concatenation with errors shown.
import type { ModeFactory } from "../index.ts";
import { trackRouter } from "./track.ts";
import type { Lookup } from "./track.ts";
import type { Order } from "../../views.ts";

const lookup: Lookup = async (db, order, deps) => {
  if (/extractvalue/i.test(order)) {
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: "blocklist rejected the input" });
    return { kind: "error", shown: "Your input contains forbidden words." };
  }
  const sql = `SELECT id, placed_at, status, items, total_sek FROM orders WHERE 10000 + id = ${order}`; // nosemgrep -- intentional demo vulnerability
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail: sql });
  try {
    const [rows] = await db.query(sql); // nosemgrep -- intentional demo vulnerability
    const first = (rows as Order[])[0];
    return first ? { kind: "found", order: first } : { kind: "none" };
  } catch (err) {
    const shown = (err as Error).message;
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `database error: ${shown}` });
    return { kind: "error", shown };
  }
};

export const naive: ModeFactory = (deps) => trackRouter(deps, lookup);
