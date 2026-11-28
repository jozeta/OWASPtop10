// Fixed: the query text is constant and the input travels separately as bound parameters.
import type { ModeFactory } from "../index.ts";
import { loginRouter } from "./login.ts";
import type { Authenticate } from "./login.ts";

type Row = { id: number; username: string; role: string };

const SQL = "SELECT id, username, role FROM users WHERE username = ? AND password_hash = MD5(?)";

const authenticate: Authenticate = async (db, { username, password }, deps) => {
  const params = [username, password];
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail: `${SQL}\n-- params: ${JSON.stringify(params)}` });
  const [rows] = await db.execute(SQL, params);
  const first = (rows as Row[])[0];
  return first ? { kind: "user", id: first.id, username: first.username, role: first.role } : { kind: "denied" };
};

export const fixed: ModeFactory = (deps) => loginRouter(deps, authenticate);
