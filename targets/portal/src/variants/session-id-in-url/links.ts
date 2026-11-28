// The pages of the session-id-in-url lesson: the portal for the Nordvik app's in-app browser, which
// drops cookies. Ordinary, safe plumbing every mode shares: with `url: true` the session token travels
// in the address (`?sid=…` on every link and form) and the sign-in page hands out a sid first; with
// `url: false` it is the portal's HttpOnly cookie and no sid is ever read. Which sids a mode accepts,
// and what its sign-in does with the sid it was given, are decided by the mode files, so the diff
// shows them.
import express from "express";
import type { Request, Router } from "express";
import { createPortal } from "../../account.ts";
import type { SignIn } from "../../account.ts";
import { cookieTransport } from "../../session.ts";
import type { SessionTransport, Sessions } from "../../session.ts";
import type { PortalDeps } from "../index.ts";

/** A sid a link may carry: a session token's shape (64 hex characters), so it needs no escaping in a link or a log. */
const SID = /^[0-9a-f]{64}$/;

/** The request's `sid` query parameter, when it has a sid's shape (never the body, never a cookie). */
export function urlSid(req: Request): string | undefined {
  const sid = req.query["sid"];
  return typeof sid === "string" && SID.test(sid) ? sid : undefined;
}

/** The session token in the URL: read from `?sid=`, carried on every link, never set or cleared anywhere. */
const urlTransport: SessionTransport = {
  read: urlSid,
  write: () => {},
  clear: () => {},
  carry: (token) => `sid=${token}`,
};

/**
 * `url: true`: the session travels in the URL, and `accept` says whether a sid from a link may be used
 * (a refused one is replaced with a new one). `url: false`: the HttpOnly cookie, and no sid is read at all.
 * `signIn` is the mode's sign-in (POST login).
 */
export type LinkOptions =
  | { url: true; accept: (sid: string, sessions: Sessions) => boolean; signIn: SignIn }
  | { url: false; signIn: SignIn };

const short = (token: string) => `${token.slice(0, 8)}…`;

/** One mode's portal, with its session in the URL or in the cookie. */
export function linkSessionRouter(deps: PortalDeps, opts: LinkOptions): Router {
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "session", detail });
  const portal = createPortal(deps, {
    transport: opts.url ? urlTransport : cookieTransport,
    // The mode's sign-in, with a trace of which token the session got.
    signIn: (req, res, kit) =>
      opts.signIn(req, res, {
        ...kit,
        start(user, o) {
          const token = kit.start(user, o);
          note(o?.token ? `adopted ${short(token)} for ${user.username} (the sid in the address)` : `started ${short(token)} for ${user.username}`);
          return token;
        },
      }),
  });
  if (!opts.url) return portal.router;

  const { accept } = opts;
  const { base, sessions } = portal;
  const router = express.Router();
  // The sign-in page always has a sid: without one, or with one the mode refuses, it hands out a new one.
  router.use((req, res, next) => {
    const sid = urlSid(req);
    if (sid === undefined ? req.method !== "GET" || req.path !== "/login" : accept(sid, sessions)) return next();
    const fresh = sessions.createAnonymous();
    note(sid === undefined ? `new sid ${short(fresh)} for the sign-in page` : `sid ${short(sid)} refused (not issued here): new sid ${short(fresh)}`);
    res.setHeader("cache-control", "no-store");
    res.redirect(303, `${base}/login?sid=${fresh}`);
  });
  router.use(portal.router);
  return router;
}
