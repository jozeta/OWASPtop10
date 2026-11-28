import express from "express";
import type { Request, Router } from "express";
import type { Collection } from "mongodb";
import { createStorefront } from "../../storefront.ts";
import { createSessions } from "../../session.ts";
import type { Member } from "../../mongo.ts";
import type { ShopDeps } from "../index.ts";
import { clubLoginPage, clubPage } from "../../views.ts";

/**
 * Looks a member up from the sign-in body. `body` is whatever the client sent: the web form posts
 * strings, the mobile app posts JSON, so a field can be an object. `"blocked"` and `"invalid"` are
 * refusals before the database is asked.
 */
export type FindMember = (club: Collection<Member>, body: Record<string, unknown>, deps: ShopDeps) => Promise<Member | null | "blocked" | "invalid">;

const COOKIE = "nordvik_club";

const cookieOf = (req: Request): string | undefined => {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === COOKIE) return rest.join("=");
  }
  return undefined;
};

/** This variant's modes differ only in `find`; sessions, pages and redirects are shared. */
export function clubRouter(deps: ShopDeps, find: FindMember): Router {
  const sf = createStorefront(deps, { links: [{ href: "/club/login", label: "Club" }] });
  const sessions = createSessions();
  const path = `${sf.base}/club`;
  const router = express.Router();
  // The JSON parser (for the mobile app) belongs to the club routes only.
  router.use(express.json({ limit: "16kb" }));

  router.get("/login", (req, res) => {
    res.type("html").send(clubLoginPage(sf.nav(req)));
  });

  router.post("/login", async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    try {
      const result = await find(deps.club, body, deps);
      if (result === "blocked") {
        res.status(400).type("html").send(clubLoginPage(sf.nav(req), "Invalid request."));
      } else if (result === "invalid" || result === null) {
        res.status(result === "invalid" ? 400 : 200).type("html").send(clubLoginPage(sf.nav(req), "Wrong member name or code."));
      } else {
        const token = sessions.create({ id: 0, username: result.member, role: "member" });
        res.cookie(COOKIE, token, { path, httpOnly: true, sameSite: "lax" });
        // An absolute path: a relative `club` from `club/login` would resolve to `club/club`.
        res.redirect(303, path);
      }
    } catch (err) {
      deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `database error: ${(err as Error).message}` });
      res.status(500).type("html").send(clubLoginPage(sf.nav(req), "Something went wrong. Please try again."));
    }
  });

  router.get("/", async (req, res) => {
    const user = sessions.get(cookieOf(req));
    if (!user) {
      res.redirect(303, `${path}/login`);
      return;
    }
    // The session holds the member name; the page is read back with a constant, typed filter.
    const member = await deps.club.findOne({ member: { $eq: user.username } });
    if (!member) {
      res.redirect(303, `${path}/login`);
      return;
    }
    res.type("html").setHeader("cache-control", "no-store").send(clubPage(sf.nav(req), member));
  });

  router.post("/logout", (req, res) => {
    sessions.destroy(cookieOf(req));
    res.clearCookie(COOKIE, { path, httpOnly: true, sameSite: "lax" });
    res.redirect(303, `${path}/login`);
  });

  sf.router.use("/club", router);
  return sf.router;
}
