// Portal sessions: an opaque random token (in a cookie, or in another transport a lesson chooses), the
// user in this process's memory. Ordinary, safe code; it is not part of any lesson's vulnerability (a
// lesson's flaw is in what it does with these: which token it accepts, where it carries it). A restart
// (Reset) signs everyone out.
import { randomBytes } from "node:crypto";
import type { Request, Response } from "express";

export interface SessionUser {
  id: number;
  username: string;
  role: string;
  /** "code": the password was right, the sign-in code not entered yet (the default gate refuses it). */
  stage?: "code";
  /** This session's anti-CSRF token (64 hex characters), for the forms and requests that change something. */
  csrf: string;
}

export interface Sessions {
  /** Starts a session for `user`, with a fresh CSRF token, and returns the session's token. */
  create(user: Omit<SessionUser, "csrf">): string;
  get(token: string | undefined): SessionUser | undefined;
  destroy(token: string | undefined): void;
  /** Ends every session of the user with this id (after a password change). */
  destroyUser(id: number): void;
  /** Starts a session with no one signed in yet (a token handed out before the sign-in) and returns its token. */
  createAnonymous(): string;
  /** Whether this process handed out `token` (signed in or not) and it is still open. */
  issued(token: string): boolean;
  /** Signs `user` in on `token`, with a fresh CSRF token, creating the entry when the token is unknown. */
  adopt(token: string, user: Omit<SessionUser, "csrf">): void;
  /** Clears the session's `stage`: the sign-in code was right. */
  promote(token: string): void;
}

/** How a mode carries its session token: read it from a request, hand it out, take it back. */
export interface SessionTransport {
  read(req: Request): string | undefined;
  /** `base` is the mode's base (`/v/<variant>/<mode>`, no trailing slash). */
  write(res: Response, base: string, token: string): void;
  clear(res: Response, base: string): void;
  /** A query parameter (`sid=…`) the views append to every in-portal link and form, for a token in the URL. */
  carry?(token: string): string;
}

/** Not the shop's `nordvik_session`: every port on 127.0.0.1 shares one cookie jar. */
export const SESSION_COOKIE = "nordvik_portal_session";
const TOKEN = /^[0-9a-f]{64}$/;

/**
 * An in-memory store; the oldest session goes once `max` are open, so memory stays bounded. Anonymous
 * sessions count toward `max` like signed-in ones, so handing out many of them pushes out the oldest
 * sessions of either kind.
 */
export function createSessions(max = 1000): Sessions {
  // null: an anonymous session (issued, no one signed in yet).
  const open = new Map<string, SessionUser | null>();
  const put = (token: string, user: SessionUser | null) => {
    open.delete(token);
    open.set(token, user);
    if (open.size > max) open.delete(open.keys().next().value!);
  };
  const newToken = () => randomBytes(32).toString("hex");
  const withCsrf = (user: Omit<SessionUser, "csrf">): SessionUser => ({ ...user, csrf: newToken() });
  return {
    create(user) {
      const token = newToken();
      put(token, withCsrf(user));
      return token;
    },
    get: (token) => (token && TOKEN.test(token) ? (open.get(token) ?? undefined) : undefined),
    destroy(token) {
      if (token) open.delete(token);
    },
    destroyUser(id) {
      for (const [token, user] of open) if (user?.id === id) open.delete(token);
    },
    createAnonymous() {
      const token = newToken();
      put(token, null);
      return token;
    },
    issued: (token) => open.has(token),
    adopt(token, user) {
      put(token, withCsrf(user));
    },
    promote(token) {
      const user = open.get(token);
      if (user) delete user.stage;
    },
  };
}

/** The session token from the request's Cookie header, if any. */
export function tokenOf(req: Request): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) return rest.join("=");
  }
  return undefined;
}

/** Cookie attributes shared by setting and clearing it: scoped to one mode's path, so modes never share a login. */
const attributes = (path: string) => ({ path, httpOnly: true, sameSite: "lax" as const });

export function setSessionCookie(res: Response, path: string, token: string): void {
  res.cookie(SESSION_COOKIE, token, attributes(path));
}

export function clearSessionCookie(res: Response, path: string): void {
  res.clearCookie(SESSION_COOKIE, attributes(path));
}

/** The session in an HttpOnly, SameSite=Lax cookie scoped to the mode's path: the portal's default. */
export const cookieTransport: SessionTransport = {
  read: tokenOf,
  write: (res, base, token) => setSessionCookie(res, `${base}/`, token),
  clear: (res, base) => clearSessionCookie(res, `${base}/`),
};
