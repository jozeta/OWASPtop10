// The shop's shared plumbing for lesson routers: sign-in form, sessions, redirects and the account
// and back-office pages. Ordinary, safe code (constant SQL, bound parameters, escaped views); a
// lesson supplies only what differs (its own `authenticate`, extra nav links and routes).
import express from "express";
import type { Request, Router } from "express";
import type { Pool } from "mysql2/promise";
import { mountAccount } from "./account.ts";
import { createSessions, setSessionCookie, tokenOf } from "./session.ts";
import type { Sessions } from "./session.ts";
import type { ShopDeps } from "./variants/index.ts";
import { FIELD_SECRET, FIELD_USER, loginPage } from "./views.ts";
import type { ShopNav } from "./views.ts";

export interface LoginAttempt {
  username: string;
  password: string;
}
export type LoginResult = { kind: "user"; id: number; username: string; role: string } | { kind: "denied" } | { kind: "blocked" };
export type Authenticate = (db: Pool, a: LoginAttempt, deps: ShopDeps) => Promise<LoginResult>;

export interface Storefront {
  router: Router;
  sessions: Sessions;
  /** `/v/<variant>/<mode>`. */
  base: string;
  /** The header's navigation for this request: the base, the signed-in user and the lesson's links. */
  nav(req: Request): ShopNav;
}

export interface StorefrontOptions {
  /** The sign-in check; defaults to `safeAuthenticate`. */
  authenticate?: Authenticate;
  /** Extra header links between Shop and Sign in. */
  links?: Array<{ href: string; label: string }>;
}

type Row = { id: number; username: string; role: string };
const SAFE_SQL = "SELECT id, username, role FROM users WHERE username = ? AND password_hash = MD5(?)";

/** The constant-SQL login every variant uses except sqli-auth-bypass's vulnerable and naive modes. */
export const safeAuthenticate: Authenticate = async (db, { username, password }) => {
  const [rows] = await db.execute(SAFE_SQL, [username, password]);
  const first = (rows as Row[])[0];
  return first ? { kind: "user", id: first.id, username: first.username, role: first.role } : { kind: "denied" };
};

const field = (req: Request, name: string): string => {
  const v = (req.body as Record<string, unknown> | undefined)?.[name];
  return typeof v === "string" ? v : "";
};

/**
 * Form, session and redirect plumbing. A successful sign-in redirects as a real shop does: admins
 * to the back office, customers to their account. Each mode has its own sessions and cookie path.
 */
export function createStorefront(deps: ShopDeps, opts: StorefrontOptions = {}): Storefront {
  const router = express.Router();
  const base = `/v/${deps.variant}/${deps.mode}`;
  const sessions = createSessions();
  const authenticate = opts.authenticate ?? safeAuthenticate;
  const nav = (req: Request): ShopNav => {
    const user = sessions.get(tokenOf(req))?.username;
    return { base, ...(user ? { user } : {}), ...(opts.links ? { links: opts.links.map((l) => ({ href: `${base}${l.href}`, label: l.label })) } : {}) };
  };

  router.get("/login", (req, res) => {
    res.type("html").send(loginPage(nav(req)));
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
    res.type("html").send(loginPage(nav(req), message));
  });
  mountAccount(router, { db: deps.db, sessions, base, nav });
  return { router, sessions, base, nav };
}
