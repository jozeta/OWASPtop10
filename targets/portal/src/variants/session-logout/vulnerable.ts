// VULNERABLE ON PURPOSE: A07 session-logout
// Sign out only tells the browser to delete its cookies. The session stays open on the server, and so
// does the remember-me token: any copy of the session cookie (an infostealer, a shared computer, an
// XSS) keeps working after Sign out, until the portal restarts.
import type { ModeFactory } from "../index.ts";
import { rememberRouter } from "./remember.ts";

export const vulnerable: ModeFactory = (deps) =>
  rememberRouter(deps, async (_req, res, ctx) => {
    ctx.clearCookies(); res.redirect(303, "login"); // nosemgrep -- intentional demo vulnerability
  });
