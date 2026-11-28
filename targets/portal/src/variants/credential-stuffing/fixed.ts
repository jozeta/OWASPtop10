// Fixed: every right password is screened against a corpus of passwords known from breaches. A hit
// gets no session: the customer is told to choose a new password and is mailed at the stored address.
// So a pair leaked by another site no longer signs anyone in, however the attacker posts it.
import { MESSAGES } from "../../account.ts";
import { sendMail } from "../../mailer.ts";
import type { ModeFactory } from "../index.ts";
import { breached, note, stuffingRouter } from "./stuffing.ts";

export const fixed: ModeFactory = (deps) =>
  stuffingRouter(deps, {
    signIn: async (_req, res, kit) => {
      const user = await kit.check();
      if (!user) return kit.refuse(MESSAGES.invalid);
      if (breached(kit.secret)) {
        note(kit, `breached password for ${user.username}: no session`);
        // After the answer, like a reset code, so the mail doesn't hold up the page.
        res.once("finish", () => {
          void sendMail(deps, {
            to: user.email,
            subject: "Your Nordvik password was found in a data breach",
            text: "Someone signed in to your Nordvik account with a password that appeared in a data breach on another site. We did not let them in. Choose a new password with Forgot your password on the sign-in page.",
          });
        });
        return kit.refuse("This password appeared in a data breach on another site. Choose a new one with Forgot your password.", { form: false });
      }
      kit.start(user);
      kit.land(user);
    },
  }).router;
