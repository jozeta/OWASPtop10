// VULNERABLE ON PURPOSE: A07 mfa-code-brute-force
// The naive fix counts wrong codes, but per sign-in: the fifth ends that sign-in. And it keeps the
// customer's code for its ten minutes, "so a late email still works", mailing the same code again on
// the next sign-in. So the attacker signs in again every five guesses, and the thousand codes take
// two hundred sign-ins instead of one.
import { randomInt } from "node:crypto";
import { MESSAGES } from "../../account.ts";
import { issueCode, liveCode, mailCode } from "../../mfa.ts";
import type { ModeFactory } from "../index.ts";
import { TOO_MANY, WRONG, askForCode, codeRouter, useCode } from "./code.ts";

const ATTEMPTS = 5;
/** Sign-ins counted at once; the oldest count goes first, so memory stays bounded. */
const COUNTED = 1000;

export const naive: ModeFactory = (deps) => {
  // Wrong codes per pending session (its token), not per code or per customer.
  const tries = new Map<string, number>();
  return codeRouter(deps, {
    digits: 3,
    signIn: async (_req, res, kit) => {
      const user = await kit.check();
      if (!user) return kit.refuse(MESSAGES.invalid);
      const live = await liveCode(deps, user.id);
      if (live) await mailCode(deps, user, live.code); // nosemgrep -- intentional demo vulnerability
      else await issueCode(deps, user, String(randomInt(0, 1000)).padStart(3, "0")); // nosemgrep -- intentional demo vulnerability
      askForCode(kit, res, user);
    },
    check: async (_req, _res, ctx) => {
      // Counted before any await, so parallel guesses can't get past the five.
      const n = (tries.get(ctx.token) ?? 0) + 1;
      tries.delete(ctx.token);
      tries.set(ctx.token, n);
      if (tries.size > COUNTED) tries.delete(tries.keys().next().value!);
      const end = () => {
        // The count stays: a guess already past the session check still counts on from five.
        ctx.sessions.destroy(ctx.token);
        ctx.refuse(TOO_MANY, { form: false });
      };
      if (n > ATTEMPTS) return end();
      const live = await liveCode(deps, ctx.user.id);
      if (live && live.code === ctx.code && (await useCode(deps, live.id))) { // nosemgrep -- intentional demo vulnerability
        tries.delete(ctx.token);
        return ctx.done();
      }
      if (n === ATTEMPTS) return end(); // nosemgrep -- intentional demo vulnerability
      ctx.refuse(WRONG);
    },
  });
};
