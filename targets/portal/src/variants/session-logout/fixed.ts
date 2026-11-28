// Fixed: Sign out ends everything that can mint a session, on the server: the session, and the
// remember-me token this browser holds (its row is deleted, so no copy of it works). Then it tells the
// browser to forget both cookies. It revokes only the token this request carries: other devices'
// sessions and tokens stay; "Sign out everywhere" would be `sessions.destroyUser` plus deleting every
// token of the customer.
import type { ModeFactory } from "../index.ts";
import { rememberRouter } from "./remember.ts";

export const fixed: ModeFactory = (deps) =>
  rememberRouter(deps, async (_req, res, ctx) => {
    ctx.sessions.destroy(ctx.token);
    await ctx.revokeRemember();
    ctx.clearCookies();
    res.redirect(303, "login");
  });
