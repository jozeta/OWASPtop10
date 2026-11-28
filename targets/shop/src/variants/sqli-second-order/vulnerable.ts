// VULNERABLE ON PURPOSE: A03 sqli-second-order
// Sign-up binds the username safely. Change password later reads that stored name back and pastes
// it into an UPDATE, "because it comes from our own database".
import type { RowDataPacket } from "mysql2/promise";
import type { ModeFactory } from "../index.ts";
import { secondOrderRouter } from "./flow.ts";
import type { SecondOrder } from "./flow.ts";

export const impl: SecondOrder = {
  acceptUsername: () => undefined,
  async changePassword(db, user, secret, deps) {
    const [[row]] = await db.execute<RowDataPacket[]>("SELECT username FROM users WHERE id = ?", [user.id]);
    const sql = `UPDATE users SET password_hash = MD5(?) WHERE username = '${row!["username"]}'`; // nosemgrep -- intentional demo vulnerability
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "sql", detail: `${sql}\n-- params: ${JSON.stringify(["…"])}` });
    await db.query(sql, [secret]); // nosemgrep -- intentional demo vulnerability
  },
};

export const vulnerable: ModeFactory = (deps) => secondOrderRouter(deps, impl);
