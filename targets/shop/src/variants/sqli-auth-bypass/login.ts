import express from "express";
import type { Request, Router } from "express";
import type { Pool } from "mysql2/promise";
import { mountAccount } from "../../account.ts";
import { createSessions, setSessionCookie } from "../../session.ts";
import type { ShopDeps } from "../index.ts";
import { FIELD_SECRET, FIELD_USER, loginPage } from "../../views.ts";

export interface LoginAttempt {
  username: string;
  password: string;
}
export type LoginResult = { kind: "user"; id: number; username: string; role: string } | { kind: "denied" } | { kind: "blocked" };
export type Authenticate = (db: Pool, a: LoginAttempt, deps: ShopDeps) => Promise<LoginResult>;

const field = (req: Request, name: string): string => {
  const v = (req.body as Record<string, unknown> | undefined)?.[name];
  return typeof v === "string" ? v : "";
};

/**
 * Shared form, session and redirect plumbing; each mode supplies only its `authenticate` (the part
 * that differs). A successful sign-in redirects as a real shop does: admins to the back office,
 * customers to their account. Each mode has its own sessions and cookie path.
 */
export function loginRouter(deps: ShopDeps, authenticate: Authenticate): Router {
  const router = express.Router();
  const base = `/v/${deps.variant}/${deps.mode}`;
  const sessions = createSessions();
  const nav = { base };

  router.get("/login", (_req, res) => {
    res.type("html").send(loginPage(nav));
  });
  router.post("/login", async (req, res) => {
    // The form fields are named `customer` and `secret`, not username/password: password managers
    // (iCloud Passwords, for one) ignore every opt-out and pop up over a field they take for a login.
    const attempt = { username: field(req, FIELD_USER), password: field(req, FIELD_SECRET) };
    let message: string;
    try {
      const result = await authenticate(deps.db, attempt, deps);
      if (result.kind === "user") {
        setSessionCookie(res, `${base}/`, sessions.create({ id: result.id, username: result.username, role: result.role }));
        res.redirect(303, result.role === "admin" ? "admin" : "account");
        return;
      }
      message = result.kind === "blocked" ? "Your input contains forbidden characters." : "Invalid username or password.";
    } catch (err) {
      deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `database error: ${(err as Error).message}` });
      message = "Something went wrong. Please try again.";
    }
    res.type("html").send(loginPage(nav, message));
  });
  mountAccount(router, { db: deps.db, sessions, base });
  return router;
}
