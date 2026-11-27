// VULNERABLE ON PURPOSE: A03 sqli-auth-bypass
// A blocklist for "--" and " OR " (case-sensitive). It misses "#" comments, "or", "||" and more,
// and the query underneath is still built by string concatenation.
import type { ModeFactory } from "../index.ts";
import { loginRouter } from "./login.ts";
import type { Authenticate } from "./login.ts";

type Row = { username: string; role: string };

const forbidden = (s: string) => s.includes("--") || s.includes(" OR ");

const authenticate: Authenticate = async (db, { username: u, password: p }, deps) => {
  if (forbidden(u) || forbidden(p)) {
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: "blocklist rejected the input" });
    return { kind: "blocked" };
  }
  const sql = `SELECT id, username, role FROM users WHERE username = '${u}' AND password_hash = MD5('${p}')`; // nosemgrep: javascript.lang.security.audit.sqli.node-mysql-sqli.node-mysql-sqli -- intentional demo vulnerability
  deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail: sql });
  const [rows] = await db.query(sql); // nosemgrep: javascript.lang.security.audit.sqli.node-mysql-sqli.node-mysql-sqli -- intentional demo vulnerability
  const first = (rows as Row[])[0];
  return first ? { kind: "user", username: first.username, role: first.role } : { kind: "denied" };
};

export const naive: ModeFactory = (deps) => loginRouter(deps, authenticate);
