// The customer app of the A02 token-in-localstorage lesson: a sign-in page and the invoices, both
// scripted by /static/a02/app.js through the mode's token API. `store` says where the browser keeps the
// token (`local`, `session`) or that it is the HttpOnly cookie (`cookie`); the script reads it from
// `<main data-token-store>`. Ordinary, safe code.
import express from "express";
import type { Router } from "express";
import type { PortalDeps } from "../variants/index.ts";
import { baseOf } from "./http.ts";
import { appHomeView, appLoginView } from "./views.ts";
import type { TokenStore } from "./views.ts";

export function appPage(deps: PortalDeps, store: TokenStore): Router {
  const router = express.Router();
  const base = baseOf(deps);
  const send = (res: express.Response, body: string) => {
    res.status(200).type("html").setHeader("cache-control", "no-store").send(body);
  };
  router.get("/app/login", (_req, res) => send(res, appLoginView(base, store)));
  router.get("/app", (_req, res) => send(res, appHomeView(base, store)));
  return router;
}
