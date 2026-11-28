// VULNERABLE ON PURPOSE: A07 user-enum-timing
// To slow down guessing, a wrong password waits 200 ms. A username that does not exist answers at
// once: there is no account to protect. Every refusal reads the same, but the clock is a list of
// customers.
import { MESSAGES } from "../../account.ts";
import type { ModeFactory } from "../index.ts";
import { FAIL_DELAY_MS, delayNote, sleep, timingRouter } from "./timing.ts";

export const vulnerable: ModeFactory = (deps) =>
  timingRouter(deps, async (_req, _res, kit) => {
    if (!(await kit.lookup())) {
      delayNote(kit, 0, false);
      return kit.refuse(MESSAGES.invalid); // nosemgrep -- intentional demo vulnerability
    }
    const user = await kit.check();
    if (!user) {
      delayNote(kit, FAIL_DELAY_MS, true);
      await sleep(FAIL_DELAY_MS);
      return kit.refuse(MESSAGES.invalid);
    }
    kit.start(user);
    kit.land(user);
  }).router;
