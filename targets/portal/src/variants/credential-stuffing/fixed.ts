// Fixed: every right password is screened against a corpus of passwords known from breaches. A hit
// gets no session and the same answer as a wrong password, so the attacker can't tell a right pair
// from a wrong one. The password never signs in again (it stays on the list), and the customer is
// mailed at the stored address to choose a new one, at most once per 15 minutes. This is the
// breach-screen layer only: a pair the corpus doesn't know still signs in.
import { MESSAGES } from "../../account.ts";
import type { ModeFactory } from "../index.ts";
import { breached, createNoticeCap, mailBreachNotice, note, stuffingRouter } from "./stuffing.ts";

export const fixed: ModeFactory = (deps) => {
  const notices = createNoticeCap();
  return stuffingRouter(deps, {
    signIn: async (_req, res, kit) => {
      const user = await kit.check();
      if (!user) return kit.refuse(MESSAGES.invalid);
      if (breached(kit.secret)) {
        note(kit, `breached password for ${user.username}: no session`);
        if (notices.first(user.id)) mailBreachNotice(deps, res, user);
        return kit.refuse(MESSAGES.invalid);
      }
      kit.start(user);
      kit.land(user);
    },
  }).router;
};
