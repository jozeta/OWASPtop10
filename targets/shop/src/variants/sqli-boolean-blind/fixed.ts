// Fixed: the username is bound as a parameter, so it is only ever a name to look up.
import type { ModeFactory } from "../index.ts";
import { registerRouter } from "./register.ts";
import type { Taken } from "./register.ts";

const SQL = "SELECT 1 FROM users WHERE username = ?";

const taken: Taken = async (db, name, deps) => {
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail: `${SQL}\n-- params: ${JSON.stringify([name])}` });
  try {
    const [rows] = await db.execute(SQL, [name]);
    return (rows as unknown[]).length > 0;
  } catch (err) {
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `database error: ${(err as Error).message}` });
    return false;
  }
};

export const fixed: ModeFactory = (deps) => registerRouter(deps, taken);
