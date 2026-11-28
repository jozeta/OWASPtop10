// VULNERABLE ON PURPOSE: A07 session-id-in-url
// The naive fix accepts only sids the portal issued: a made-up sid gets a new one on the sign-in page.
// But anyone can ask the portal for a sid (open the sign-in page), so the attacker's link first does
// that, logs the sid it was given and sends Erik on with it. The sign-in still keeps that sid, and the
// session still travels in the address.
import { MESSAGES } from "../../account.ts";
import type { ModeFactory } from "../index.ts";
import { linkSessionRouter, urlSid } from "./links.ts";

export const naive: ModeFactory = (deps) =>
  linkSessionRouter(deps, {
    url: true,
    accept: (sid, s) => s.issued(sid), // nosemgrep -- intentional demo vulnerability
    signIn: async (req, _res, kit) => {
      const user = await kit.check();
      if (!user) return kit.refuse(MESSAGES.invalid);
      const sid = urlSid(req);
      kit.start(user, { token: sid }); // nosemgrep -- intentional demo vulnerability
      kit.land(user);
    },
  });
