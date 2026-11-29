// The pages of the session-logout lesson: the portal with "Keep me signed in" and a Sign out that the
// mode passes in. Ordinary, safe plumbing every mode shares: a remember-me token is 32 random bytes,
// stored only as its SHA-256, valid for 30 days, used up when it starts a new session (it is
// replaced by a fresh one), and deleted, every one of the customer's, when a password reset changes
// the password. What Sign out ends is decided by the mode files, so the diff shows it.
import { createHash, randomBytes } from "node:crypto";
import express from "express";
import type { Request, Response, Router } from "express";
import { MESSAGES, createPortal, field, scopeOf } from "../../account.ts";
import type { PortalUser } from "../../account.ts";
import { SESSION_COOKIE } from "../../session.ts";
import type { Sessions } from "../../session.ts";
import { traceDbError, traceSql } from "../../trace.ts";
import { QUIET, html } from "../../views.ts";
import type { PortalDeps } from "../index.ts";

/** Not the session cookie: it outlives the session and the browser, for 30 days. */
export const REMEMBER_COOKIE = "nordvik_portal_remember";
const REMEMBER_DAYS = 30;
/** At most this many remember-me tokens per customer and mode (devices); a new one pushes out the oldest. */
const REMEMBER_MAX = 10;
const TOKEN = /^[0-9a-f]{64}$/;

const ISSUE_SQL = "INSERT INTO remember_tokens (scope, customer_id, token_hash) VALUES ($1, $2, $3)";
const PRUNE_SQL = `DELETE FROM remember_tokens WHERE scope = $1 AND customer_id = $2
   AND (created_at <= now() - interval '${REMEMBER_DAYS} days'
        OR id NOT IN (SELECT id FROM remember_tokens WHERE scope = $1 AND customer_id = $2 ORDER BY id DESC LIMIT ${REMEMBER_MAX}))`;
// Using a token deletes it, so it starts one session only; the DELETE is the check, so there is no race.
const USE_SQL = `WITH used AS (
DELETE FROM remember_tokens WHERE scope = $1 AND token_hash = $2 AND created_at > now() - interval '${REMEMBER_DAYS} days'
RETURNING customer_id)
SELECT c.id, c.username, c.role, c.email FROM used u JOIN customers c ON c.id = u.customer_id`;
const REVOKE_SQL = "DELETE FROM remember_tokens WHERE scope = $1 AND token_hash = $2";
// A new password (the built-in reset) ends every remember-me token of the customer in this mode.
const REVOKE_ALL_SQL = "DELETE FROM remember_tokens WHERE scope = $1 AND customer_id = $2";
const VALID_SQL =`SELECT 1 FROM remember_tokens WHERE scope = $1 AND token_hash = $2 AND created_at > now() - interval '${REMEMBER_DAYS} days'`;

export interface LogoutContext {
  sessions: Sessions;
  /** The request's session token, if any. */
  token?: string;
  /** The request's remember-me token, if any. */
  remember?: string;
  /** Tells the browser to delete both cookies (it need not obey; a copy elsewhere keeps them). */
  clearCookies(): void;
  /** Deletes the request's remember-me token on the server, so no copy of it starts a session again. */
  revokeRemember(): Promise<void>;
  base: string;
}

/** What a mode's Sign out (POST logout) does. */
export type Logout = (req: Request, res: Response, ctx: LogoutContext) => Promise<void>;

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/** The remember-me token from the request's Cookie header, when it has the token's shape. */
function rememberOf(req: Request): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === REMEMBER_COOKIE) {
      const value = rest.join("=");
      return TOKEN.test(value) ? value : undefined;
    }
  }
  return undefined;
}

/** HttpOnly, SameSite=Lax, scoped to the mode's path like the session cookie. */
const attributes = (base: string) => ({ path: `${base}/`, httpOnly: true, sameSite: "lax" as const });

/** The request's Cookie header with the session cookie replaced by `token`, so this request is signed in too. */
const withSession = (cookie: string, token: string): string =>
  [...cookie.split(";").map((p) => p.trim()).filter((p) => p && !p.startsWith(`${SESSION_COOKIE}=`)), `${SESSION_COOKIE}=${token}`].join("; ");

/**
 * One mode's portal with "Keep me signed in": the sign-in issues a remember-me token when the box is
 * ticked, a request with no live session and a valid token gets a new session, and POST logout is the
 * mode's own `logout`.
 */
export function rememberRouter(deps: PortalDeps, logout: Logout): Router {
  const { db } = deps;
  const scope = scopeOf(deps);
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "session", detail });

  const issue = async (res: Response, base: string, user: PortalUser): Promise<void> => {
    const token = randomBytes(32).toString("hex");
    const params = [scope, user.id, sha256(token)];
    traceSql(deps, ISSUE_SQL, params);
    await db.query(ISSUE_SQL, params);
    await db.query(PRUNE_SQL, [scope, user.id]);
    res.cookie(REMEMBER_COOKIE, token, { ...attributes(base), maxAge: REMEMBER_DAYS * 86_400_000 });
    note(`remember-me token issued for ${user.username}`);
  };

  const portal = createPortal(deps, {
    builtin: { logout: false },
    loginFields: () => html`<label class="check"><input type="checkbox" name="remember" value="on" ${QUIET}> Keep me signed in</label>`,
    signIn: async (req, res, kit) => {
      const user = await kit.check();
      if (!user) return kit.refuse(MESSAGES.invalid);
      kit.start(user);
      if (field(req, "remember") === "on") await issue(res, kit.base, user);
      kit.land(user);
    },
    // The reset already ends the customer's sessions; a remember-me token would mint a new one.
    onPasswordChange: async (customerId) => {
      const params = [scope, customerId];
      traceSql(deps, REVOKE_ALL_SQL, params);
      await db.query(REVOKE_ALL_SQL, params);
    },
  });
  const { base, sessions } = portal;
  const clearRemember = (res: Response) => res.clearCookie(REMEMBER_COOKIE, attributes(base));

  const router = express.Router();

  // Remember-me: no live session, but a token. A valid one is used up and starts a new session (with
  // a fresh token for the next time); anything else is deleted from the browser. A request with a
  // live session never reaches this, so it never clears the cookie. Known limit: two parallel
  // requests that both bring the same token and no live session race; the loser clears the cookie,
  // possibly after the winner set the fresh one, and the browser has to sign in again.
  router.use(async (req, res, next) => {
    const cookie = req.headers.cookie;
    if (!cookie?.includes(`${REMEMBER_COOKIE}=`) || portal.admitted(req) || (req.method === "POST" && req.path === "/logout")) return next();
    const remember = rememberOf(req);
    try {
      const found = remember ? (await db.query<PortalUser>(USE_SQL, [scope, sha256(remember)])).rows[0] : undefined;
      if (!found) {
        clearRemember(res);
        return next();
      }
      const token = sessions.create({ id: found.id, username: found.username, role: found.role });
      portal.transport.write(res, base, token);
      req.headers.cookie = withSession(cookie, token);
      note(`restored from remember-me for ${found.username}`);
      await issue(res, base, found);
    } catch (err) {
      traceDbError(deps, err);
    }
    next();
  });

  router.post("/logout", async (req, res) => {
    const token = portal.token(req);
    const remember = rememberOf(req);
    const who = sessions.get(token)?.username;
    try {
      await logout(req, res, {
        sessions,
        ...(token ? { token } : {}),
        ...(remember ? { remember } : {}),
        clearCookies() {
          portal.transport.clear(res, base);
          clearRemember(res);
        },
        async revokeRemember() {
          if (!remember) return;
          const params = [scope, sha256(remember)];
          traceSql(deps, REVOKE_SQL, params);
          await db.query(REVOKE_SQL, params);
        },
        base,
      });
      // What the Sign out left behind on the server, for the presenter's trace strip.
      const open = sessions.get(token) ? "session still open on the server" : "session ended";
      const kept = remember ? ((await db.query(VALID_SQL, [scope, sha256(remember)])).rows.length > 0 ? ", remember-me token still valid" : ", remember-me token revoked") : "";
      note(`signed out ${who ?? "(no session)"}: ${open}${kept}`);
    } catch (err) {
      traceDbError(deps, err);
      if (!res.headersSent) res.redirect(303, "login");
    }
  });

  router.use(portal.router);
  return router;
}
