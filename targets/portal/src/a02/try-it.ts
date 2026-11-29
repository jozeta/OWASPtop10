// The "Try it" console of the A02 JWT lessons (R16): a token field, the token decoded beside it, two
// buttons that call the mode's API and the answer as the portal's own tables. It needs no sign-in. A
// `nordvik_try_token` cookie (the collector's use-cookie page sets it) pre-fills the field once: it is
// cleared in the same response, so a reload shows an empty field. The API itself never reads it.
// Ordinary, safe code: the token goes through the `html` tag.
import express from "express";
import type { Router } from "express";
import type { PortalDeps } from "../variants/index.ts";
import { baseOf, readCookie } from "./http.ts";
import { tryItView } from "./views.ts";

export const TRY_COOKIE = "nordvik_try_token";
/** A token longer than this is not pre-filled (a cookie holds about 4 KB anyway). */
const MAX_TOKEN = 4096;

/** `GET api`: the console. `session` is true for a mode whose "Get my token" starts a cookie session (`api/v2/session`). */
export function tryItPage(deps: PortalDeps, opts: { session?: boolean } = {}): Router {
  const router = express.Router();
  const base = baseOf(deps);
  router.get("/api", (req, res) => {
    const sent = readCookie(req, TRY_COOKIE);
    if (sent !== undefined) {
      // Used once: the same response takes it back, on the path the collector set it for.
      res.append("set-cookie", `${TRY_COOKIE}=; Path=${base}/; Max-Age=0; HttpOnly; SameSite=Lax`);
    }
    const token = sent !== undefined && sent.length <= MAX_TOKEN ? sent : "";
    res
      .status(200)
      .type("html")
      .setHeader("cache-control", "no-store")
      .send(tryItView({ base }, { api: `${base}/api/v2/`, token, session: opts.session === true }));
  });
  return router;
}
