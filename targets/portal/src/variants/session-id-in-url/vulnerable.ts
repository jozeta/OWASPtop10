// VULNERABLE ON PURPOSE: A07 session-id-in-url
// The session travels in the address, and the portal takes any sid a link brings: the sign-in signs
// the customer in on that very sid. So the attacker sends Erik a link with a sid she chose, and once
// he signs in, the same sid opens his invoices for her. The address is also in his history, in proxy
// logs and in every screenshot or link he shares.
import { MESSAGES } from "../../account.ts";
import type { ModeFactory } from "../index.ts";
import { linkSessionRouter, urlSid } from "./links.ts";

export const vulnerable: ModeFactory = (deps) =>
  linkSessionRouter(deps, {
    url: true,
    accept: () => true, // nosemgrep -- intentional demo vulnerability
    signIn: async (req, _res, kit) => {
      const user = await kit.check();
      if (!user) return kit.refuse(MESSAGES.invalid);
      const sid = urlSid(req);
      kit.start(user, { token: sid }); // nosemgrep -- intentional demo vulnerability
      kit.land(user);
    },
  });
