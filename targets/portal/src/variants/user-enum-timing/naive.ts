// VULNERABLE ON PURPOSE: A07 user-enum-timing
// The naive fix makes an unknown name wait too, a random 0 to 200 ms, so a single request is a coin
// toss. But a customer's failure still costs bcrypt plus the full 200 ms every time: the mean of ten
// requests is about 100 ms for a stranger and over 200 ms for a customer.
import { randomInt } from "node:crypto";
import { MESSAGES } from "../../account.ts";
import type { ModeFactory } from "../index.ts";
import { FAIL_DELAY_MS, delayNote, sleep, timingRouter } from "./timing.ts";

export const naive: ModeFactory = (deps) =>
  timingRouter(deps, async (_req, _res, kit) => {
    if (!(await kit.lookup())) {
      const jitter = randomInt(0, FAIL_DELAY_MS + 1); // nosemgrep -- intentional demo vulnerability
      delayNote(kit, jitter, false);
      await sleep(jitter);
      return kit.refuse(MESSAGES.invalid);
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
