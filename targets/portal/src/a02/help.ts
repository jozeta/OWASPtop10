// VULNERABLE ON PURPOSE: A02 token-in-localstorage
// The help page's search term goes from the URL fragment into the page with innerHTML (public/a02/help.js): a DOM XSS, in all three modes (R11). It is the vector for stealing the token; the lesson is where the token lives.
import express from "express";
import type { Router } from "express";
import type { PortalDeps } from "../variants/index.ts";
import { baseOf } from "./http.ts";
import { helpView } from "./views.ts";

export function helpPage(deps: PortalDeps): Router {
  const router = express.Router();
  const base = baseOf(deps);
  router.get("/help", (_req, res) => {
    res.status(200).type("html").setHeader("cache-control", "no-store").send(helpView(base));
  });
  return router;
}
