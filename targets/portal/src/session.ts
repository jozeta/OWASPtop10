// Portal sessions: an opaque random token in a cookie, the user in this process's memory. Ordinary,
// safe code; it is not part of any lesson's vulnerability. A restart (Reset) signs everyone out.
import { randomBytes } from "node:crypto";
import type { Request, Response } from "express";

export interface SessionUser {
  id: number;
  username: string;
  role: string;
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
}

/** Not the shop's `nordvik_session`: every port on 127.0.0.1 shares one cookie jar. */
export const SESSION_COOKIE = "nordvik_portal_session";
const TOKEN = /^[0-9a-f]{64}$/;

/** An in-memory store; the oldest session goes once `max` are open, so memory stays bounded. */
export function createSessions(max = 1000): Sessions {
  const open = new Map<string, SessionUser>();
  return {
    create(user) {
      const token = randomBytes(32).toString("hex");
      open.set(token, { ...user, csrf: randomBytes(32).toString("hex") });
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
const attributes = (path: string) => ({ path, httpOnly: true, sameSite: "lax" as const });

export function setSessionCookie(res: Response, path: string, token: string): void {
  res.cookie(SESSION_COOKIE, token, attributes(path));
}

export function clearSessionCookie(res: Response, path: string): void {
  res.clearCookie(SESSION_COOKIE, attributes(path));
}
