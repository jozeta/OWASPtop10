// VULNERABLE ON PURPOSE: A01 vertical-admin-api
// The naive fix guards the admin API in one middleware before every route, by path prefix. The check is
// case-sensitive and Express's routes are not: `api/Admin/invoices/<number>/paid` misses the prefix and
// still reaches the route, which only checks that someone is signed in.
import type { ModeFactory } from "../index.ts";
import { officeRouter, requireAdmin, requireSignedIn } from "./office.ts";

export const naive: ModeFactory = (deps) =>
  officeRouter(deps, {
    before: (req, res, next) => (req.path.startsWith("/api/admin/") ? requireAdmin(req, res, next) : next()), // nosemgrep -- intentional demo vulnerability
    api: [requireSignedIn],
  });
