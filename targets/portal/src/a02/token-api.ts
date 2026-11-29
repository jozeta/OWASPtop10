// The portal's token API of the A02 JWT lessons (R9), one per variant and mode:
//   POST api/v2/token            username + password (form or JSON) → {"token": "…"}
//   GET  api/v2/invoices         the bearer's own invoices
//   GET  api/v2/admin/customers  role admin only, else 403 {"error":"admins only"}
// plus the Try it console at `api` (try-it.ts). What differs per mode is the TokenScheme: how a token is
// made and, above all, checked (`verify`), which lives in the mode's own file. With `cookie: true` the
// token travels in the HttpOnly `nordvik_app_token` cookie (POST api/v2/session) instead of a bearer.
// This file is ordinary, safe code: a token the mode refuses is a 401 with one body for every reason.
import express from "express";
import type { Request, Response, Router } from "express";
import { CHECK_SQL, DUMMY_HASH } from "../account.ts";
import { traceSql } from "../trace.ts";
import type { PortalDeps } from "../variants/index.ts";
import { INVOICES_SHOWN, day } from "../views.ts";
import { baseOf, ownOriginOrNone, readCookie } from "./http.ts";
import { tryItPage } from "./try-it.ts";

export interface Claims {
  sub: string;
  role: "customer" | "admin";
  iat: number;
  exp: number;
  iss: string;
  aud: string;
}

/** How a mode makes and checks tokens: `verify` answers the claims, or null for any token it refuses (it may also throw: that is a 401 too). */
export interface TokenScheme {
  issue(claims: Claims): Promise<string>;
  verify(token: string): Promise<Claims | null>;
}

export const APP_COOKIE = "nordvik_app_token";
export const TOKEN_TTL_SECONDS = 3600;
export const TOKEN_ISSUER = "nordvik-portal";
export const TOKEN_AUDIENCE = "nordvik-app";
const MAX_TOKEN = 4096;
const MAX_FIELD = 256;
/** The one answer to every token a mode refuses: no reason is given. */
const INVALID = '{"error":"invalid token"}';

const CUSTOMER_SQL = "SELECT id, username FROM customers WHERE username = $1";
const INVOICES_SQL = `SELECT number, description, amount_sek, status, issued FROM invoices WHERE customer_id = $1 ORDER BY issued DESC, id DESC LIMIT ${INVOICES_SHOWN}`;
const CUSTOMERS_SQL = "SELECT username, full_name, email FROM customers ORDER BY id LIMIT 20";

const field = (body: unknown, name: string): string => {
  const v = (body as Record<string, unknown> | undefined)?.[name];
  return typeof v === "string" && v.length <= MAX_FIELD ? v : "";
};

export function tokenApi(deps: PortalDeps, scheme: TokenScheme, opts: { cookie?: boolean } = {}): Router {
  const { db } = deps;
  const router = express.Router();
  const base = baseOf(deps);
  const cookieMode = opts.cookie === true;

  const send = (res: Response, status: number, body: unknown) => {
    res.status(status).type("json").setHeader("cache-control", "no-store").send(typeof body === "string" ? body : JSON.stringify(body));
  };
  const refuse = (res: Response) => {
    res.setHeader("www-authenticate", 'Bearer realm="nordvik"');
    send(res, 401, INVALID);
  };

  /** The token as this mode carries it: the bearer, or (cookie mode) the cookie. */
  const tokenOf = (req: Request): string | undefined => {
    const raw = cookieMode ? readCookie(req, APP_COOKIE) : /^Bearer ([^\s]+)$/i.exec(req.get("authorization") ?? "")?.[1];
    return raw && raw.length <= MAX_TOKEN ? raw : undefined;
  };

  /** The claims of a token the mode accepts for a customer that exists, else null. */
  async function authenticate(req: Request): Promise<{ claims: Claims; id: number } | null> {
    const token = tokenOf(req);
    if (!token) return null;
    let claims: Claims | null;
    try {
      claims = await scheme.verify(token);
    } catch {
      return null;
    }
    if (!claims || typeof claims.sub !== "string") return null;
    // Expiry is the plumbing's check, whatever the mode's verify accepted: a token past its exp (or with none) is refused.
    if (typeof claims.exp !== "number" || !(claims.exp > Date.now() / 1000)) return null;
    traceSql(deps, CUSTOMER_SQL, [claims.sub]);
    const { rows } = await db.query<{ id: number }>(CUSTOMER_SQL, [claims.sub]);
    return rows[0] ? { claims, id: rows[0].id } : null;
  }

  /** The portal's own password check; the claims for the customer who signed in, or null. */
  async function signIn(req: Request): Promise<Claims | null> {
    const username = field(req.body, "username");
    const password = field(req.body, "password");
    if (!username || !password) return null;
    const params = [username, password, DUMMY_HASH];
    traceSql(deps, CHECK_SQL, params);
    const { rows } = await db.query<{ username: string; role: string }>(CHECK_SQL, params);
    const user = rows[0];
    if (!user) return null;
    const iat = Math.floor(Date.now() / 1000);
    return { sub: user.username, role: user.role === "admin" ? "admin" : "customer", iat, exp: iat + TOKEN_TTL_SECONDS, iss: TOKEN_ISSUER, aud: TOKEN_AUDIENCE };
  }

  router.use("/api/v2", express.json({ limit: "4kb" }));

  // Cookie mode hands a token to the browser only as the HttpOnly cookie (api/v2/session): no endpoint puts one in a page.
  if (!cookieMode) {
    router.post("/api/v2/token", async (req, res) => {
      const claims = await signIn(req);
      if (!claims) return send(res, 401, { error: "invalid credentials" });
      send(res, 200, { token: await scheme.issue(claims) });
    });
  }

  if (cookieMode) {
    router.post("/api/v2/session", async (req, res) => {
      if (!ownOriginOrNone(req, deps)) return send(res, 403, { error: "forbidden" });
      const claims = await signIn(req);
      if (!claims) return send(res, 401, { error: "invalid credentials" });
      const token = await scheme.issue(claims);
      // Plain HTTP on 8082, said in the lesson: no Secure flag.
      res.cookie(APP_COOKIE, token, { path: `${base}/`, httpOnly: true, sameSite: "strict", maxAge: TOKEN_TTL_SECONDS * 1000 });
      send(res, 200, { ok: true, sub: claims.sub });
    });
    router.post("/api/v2/logout", (req, res) => {
      if (!ownOriginOrNone(req, deps)) return send(res, 403, { error: "forbidden" });
      res.clearCookie(APP_COOKIE, { path: `${base}/`, httpOnly: true, sameSite: "strict" });
      send(res, 200, { ok: true });
    });
  }

  router.get("/api/v2/invoices", async (req, res) => {
    const who = await authenticate(req);
    if (!who) return refuse(res);
    traceSql(deps, INVOICES_SQL, [who.id]);
    const { rows } = await db.query<{ number: string; description: string; amount_sek: number; status: string; issued: unknown }>(INVOICES_SQL, [who.id]);
    send(res, 200, { invoices: rows.map((r) => ({ number: r.number, date: day(r.issued), description: r.description, amount_sek: r.amount_sek, status: r.status })) });
  });

  router.get("/api/v2/admin/customers", async (req, res) => {
    const who = await authenticate(req);
    if (!who) return refuse(res);
    if (who.claims.role !== "admin") return send(res, 403, { error: "admins only" });
    traceSql(deps, CUSTOMERS_SQL);
    const { rows } = await db.query<{ username: string; full_name: string; email: string }>(CUSTOMERS_SQL);
    send(res, 200, { customers: rows.map((r) => ({ username: r.username, name: r.full_name, email: r.email })) });
  });

  // A body that is not valid JSON (or too large) keeps its client-error status (400, 413); anything without one is a 500.
  router.use("/api/v2", (err: unknown, _req: Request, res: Response, next: (e?: unknown) => void) => {
    if (res.headersSent) return next(err);
    const status = (err as { status?: unknown } | null)?.status;
    if (typeof status === "number" && status >= 400 && status < 500) return send(res, status, { error: "bad request" });
    send(res, 500, { error: "server error" });
  });

  router.use(tryItPage(deps, { session: cookieMode }));
  return router;
}
