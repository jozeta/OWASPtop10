import express from "express";
import type { Request, Router } from "express";
import type { Pool } from "mysql2/promise";
import type { ShopDeps } from "../index.ts";
import { loginPage } from "../../views.ts";

export interface LoginAttempt {
  username: string;
  password: string;
}
export type LoginResult = { kind: "user"; username: string; role: string } | { kind: "denied" } | { kind: "blocked" };
export type Authenticate = (db: Pool, a: LoginAttempt, deps: ShopDeps) => Promise<LoginResult>;

const field = (req: Request, name: string): string => {
  const v = (req.body as Record<string, unknown> | undefined)?.[name];
  return typeof v === "string" ? v : "";
};

/** Shared form + response plumbing; each mode supplies only its `authenticate` (the part that differs). */
export function loginRouter(deps: ShopDeps, authenticate: Authenticate): Router {
  const router = express.Router();
  router.get("/login", (_req, res) => {
    res.type("html").send(loginPage());
  });
  router.post("/login", async (req, res) => {
    const attempt = { username: field(req, "username"), password: field(req, "password") };
    let message: { text: string; ok: boolean };
    try {
      const result = await authenticate(deps.db, attempt, deps);
      message =
        result.kind === "user"
          ? { text: `Signed in as ${result.username} (${result.role})`, ok: true }
          : result.kind === "blocked"
            ? { text: "Your input contains forbidden characters.", ok: false }
            : { text: "Invalid username or password.", ok: false };
    } catch (err) {
      deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `database error: ${(err as Error).message}` });
      message = { text: "Something went wrong. Please try again.", ok: false };
    }
    res.type("html").send(loginPage(message));
  });
  return router;
}
