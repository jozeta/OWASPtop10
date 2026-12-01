// Shop sessions: an opaque random token in a cookie, the user in this process's memory. Ordinary,
// safe code; it is not part of any lesson's vulnerability. A restart (Reset) signs everyone out.
import { randomBytes } from "node:crypto";
import type { Request, Response } from "express";

export interface SessionUser {
  id: number;
  username: string;
  role: string;
  /** The user who switched into this session (`?_switch_user`, A05 debug-switch-user), for `_exit`. */
  switchedFrom?: SessionUser;
}

export interface Sessions {
  /** Starts a session for `user` and returns its token. */
  create(user: SessionUser): string;
  get(token: string | undefined): SessionUser | undefined;
  destroy(token: string | undefined): void;
  /** Ends every session of the user with this id (after a password change). */
  destroyUser(id: number): void;
}

export const SESSION_COOKIE = "nordvik_session";
const TOKEN = /^[0-9a-f]{64}$/;

/** An in-memory store; the oldest session goes once `max` are open, so memory stays bounded. */
export function createSessions(max = 1000): Sessions {
  const open = new Map<string, SessionUser>();
  return {
    create(user) {
      const token = randomBytes(32).toString("hex");
      open.set(token, { ...user });
      if (open.size > max) open.delete(open.keys().next().value!);
      return token;
    },
    get: (token) => (token && TOKEN.test(token) ? open.get(token) : undefined),
    destroy(token) {
      if (token) open.delete(token);
    },
    destroyUser(id) {
      for (const [token, user] of open) if (user.id === id) open.delete(token);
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
const attributes = (path: string, httpOnly: boolean) => ({ path, httpOnly, sameSite: "lax" as const });

export interface CookieOptions {
  /** Default `true`. Only a lesson about cookie theft turns it off. */
  httpOnly: boolean;
}

export function setSessionCookie(res: Response, path: string, token: string, opts: CookieOptions = { httpOnly: true }): void {
  res.cookie(SESSION_COOKIE, token, attributes(path, opts.httpOnly));
}

export function clearSessionCookie(res: Response, path: string, opts: CookieOptions = { httpOnly: true }): void {
  res.clearCookie(SESSION_COOKIE, attributes(path, opts.httpOnly));
}
