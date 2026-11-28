// VULNERABLE ON PURPOSE: A07 session-logout
// The naive fix ends the session on the server at Sign out, so a copied session cookie is dead. But
// it forgets the remember-me token: that row stays valid for 30 days, and a copy of the whole cookie
// jar quietly gets a new session from it.
import type { ModeFactory } from "../index.ts";
import { rememberRouter } from "./remember.ts";

export const naive: ModeFactory = (deps) =>
  rememberRouter(deps, async (_req, res, ctx) => {
    ctx.sessions.destroy(ctx.token); ctx.clearCookies(); res.redirect(303, "login"); // nosemgrep -- intentional demo vulnerability
  });
