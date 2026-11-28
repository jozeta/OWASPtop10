// VULNERABLE ON PURPOSE: A07 mfa-code-brute-force
// The sign-in code has three digits, and nothing counts the guesses: one pending sign-in can try all
// thousand codes, and ffuf does that in seconds.
import { randomInt } from "node:crypto";
import { MESSAGES } from "../../account.ts";
import { issueCode, liveCode } from "../../mfa.ts";
import type { ModeFactory } from "../index.ts";
import { WRONG, askForCode, codeRouter, useCode } from "./code.ts";

export const vulnerable: ModeFactory = (deps) =>
  codeRouter(deps, {
    digits: 3,
    signIn: async (_req, res, kit) => {
      const user = await kit.check();
      if (!user) return kit.refuse(MESSAGES.invalid);
      await issueCode(deps, user, String(randomInt(0, 1000)).padStart(3, "0")); // nosemgrep -- intentional demo vulnerability
      askForCode(kit, res, user);
    },
    check: async (_req, _res, ctx) => {
      const live = await liveCode(deps, ctx.user.id);
      if (live && live.code === ctx.code && (await useCode(deps, live.id))) return ctx.done(); // nosemgrep -- intentional demo vulnerability
      ctx.refuse(WRONG);
    },
  });
