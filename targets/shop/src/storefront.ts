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
import type { ProductImage, Safe, ShopNav } from "./views.ts";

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

/** What a lesson's own routes (`extend`) may use: the mode's base, its sessions and the signed-in user. */
export interface StorefrontContext {
  /** `/v/<variant>/<mode>`. */
  base: string;
  /** The session cookie's path. */
  cookiePath: string;
  sessions: Sessions;
  userOf(req: Request): { id: number; username: string; role: string } | undefined;
}

export interface StorefrontOptions {
  /** The sign-in check; defaults to `safeAuthenticate`. */
  authenticate?: Authenticate;
  /** Extra header links between Shop and Sign in. */
  links?: Array<{ href: string; label: string }>;
  /** A Content-Security-Policy for every page of this mode (the first middleware); default: the shop-wide one. */
  csp?: string;
  /** The session cookie's attributes; `httpOnly` defaults to `true`, and clearing uses the same ones. */
  cookie?: { httpOnly: boolean };
  /** A notice shown above the sign-in form (the view must already be escaped markup). */
  loginNotice?: (req: Request) => Safe | undefined;
  /** Extra back-office entries (a lesson's Support inbox), after the standard ones. */
  officeLinks?: Array<{ href: string; label: string }>;
  /**
   * A session store and cookie path shared by several modes (A02's key-in-bundle: the presenter signs Anna in
   * once and the lesson's three parts use that one sign-in). Default: this mode's own store and `<base>/`.
   */
  session?: { sessions: Sessions; path: string };
  /** A lesson's own middleware and routes, registered before the standard ones (A05's developer toolbar). */
  extend?: (router: Router, ctx: StorefrontContext) => void;
  /** Markup appended to every page of the mode, after `<main>` (A05's developer toolbar strip). */
  afterMain?: (req: Request) => Safe | undefined;
  /** A product's picture on the shop's cards (A05's assets bucket); default: no pictures. */
  productImage?: ProductImage;
  /**
   * Where a customer lands after signing in, relative to the mode's base (A06's product page, whose review form
   * has its own sign-in); default `account`. Administrators always land in the back office.
   */
  landing?: string;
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
  const sessions = opts.session?.sessions ?? createSessions();
  const cookiePath = opts.session?.path ?? `${base}/`;
  const authenticate = opts.authenticate ?? safeAuthenticate;
  const cookie = opts.cookie ?? { httpOnly: true };
  const prefixed = (links: Array<{ href: string; label: string }>) => links.map((l) => ({ href: `${base}${l.href}`, label: l.label }));
  const nav = (req: Request): ShopNav => {
    const user = sessions.get(tokenOf(req))?.username;
    return {
      base,
      ...(user ? { user } : {}),
      ...(opts.links ? { links: prefixed(opts.links) } : {}),
      ...(opts.officeLinks ? { officeLinks: prefixed(opts.officeLinks) } : {}),
      ...(opts.afterMain ? { afterMain: opts.afterMain(req) } : {}),
      ...(opts.productImage ? { productImage: opts.productImage } : {}),
    };
  };

  if (opts.csp !== undefined) {
    const csp = opts.csp;
    router.use((_req, res, next) => {
      res.setHeader("Content-Security-Policy", csp);
      next();
    });
  }

  opts.extend?.(router, { base, cookiePath, sessions, userOf: (req) => sessions.get(tokenOf(req)) });

  router.get("/login", (req, res) => {
    res.type("html").send(loginPage(nav(req), undefined, opts.loginNotice?.(req)));
  });
  router.post("/login", async (req, res) => {
    // The form fields are named `customer` and `secret`, not username/password: password managers
    // (iCloud Passwords, for one) ignore every opt-out and pop up over a field they take for a login.
    const attempt = { username: field(req, FIELD_USER), password: field(req, FIELD_SECRET) };
    let message: string;
    try {
      const result = await authenticate(deps.db, attempt, deps);
      if (result.kind === "user") {
        setSessionCookie(res, cookiePath, sessions.create({ id: result.id, username: result.username, role: result.role }), cookie);
        res.redirect(303, result.role === "admin" ? "admin" : (opts.landing ?? "account"));
        return;
      }
      message = result.kind === "blocked" ? "Your input contains forbidden characters." : "Invalid username or password.";
    } catch (err) {
      deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `database error: ${(err as Error).message}` });
      message = "Something went wrong. Please try again.";
    }
    res.type("html").send(loginPage(nav(req), message, opts.loginNotice?.(req)));
  });
  mountAccount(router, { db: deps.db, sessions, base, nav, cookie, cookiePath });
  return { router, sessions, base, nav };
}
