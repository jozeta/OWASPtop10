// Fixed: the session is the portal's HttpOnly, SameSite=Lax cookie, never part of the address, and
// the sign-in starts it with a new token, whatever the browser brought. No sid is read from a link, so
// a sid in a URL is ignored: it signs nobody in and starts no session.
import { passwordSignIn } from "../../account.ts";
import type { ModeFactory } from "../index.ts";
import { linkSessionRouter } from "./links.ts";

export const fixed: ModeFactory = (deps) =>
  linkSessionRouter(deps, {
    url: false,
    // Never asked: with the cookie, no sid is read.
    accept: () => false,
    signIn: passwordSignIn,
  });
