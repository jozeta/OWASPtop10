// VULNERABLE ON PURPOSE: A03 sqli-auth-bypass
// The credentials are pasted straight into the SQL text, so a quote ends the string and a comment
// removes the password check.
import type { ModeFactory } from "../index.ts";
import { loginRouter } from "./login.ts";
import type { Authenticate } from "./login.ts";

type Row = { id: number; username: string; role: string };

const authenticate: Authenticate = async (db, { username: u, password: p }, deps) => {
  const sql = `SELECT id, username, role FROM users WHERE username = '${u}' AND password_hash = MD5('${p}')`; // nosemgrep -- intentional demo vulnerability
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail: sql });
  const [rows] = await db.query(sql); // nosemgrep -- intentional demo vulnerability
  const first = (rows as Row[])[0];
  return first ? { kind: "user", id: first.id, username: first.username, role: first.role } : { kind: "denied" };
};

export const vulnerable: ModeFactory = (deps) => loginRouter(deps, authenticate);
