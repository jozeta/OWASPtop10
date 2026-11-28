// VULNERABLE ON PURPOSE: A03 xss-keylogger
// The naive fix adds a Content-Security-Policy, but one that allows 'unsafe-inline': a script from
// another origin is blocked, and a keylogger written into an inline onerror handler runs anyway.
import type { ModeFactory } from "../index.ts";
import { Safe, presenterOrigin } from "../../views.ts";
import { keyloggerRouter, msgOf } from "./notice.ts";

export const naive: ModeFactory = (deps) =>
  keyloggerRouter(
    deps,
    (req) => {
      const msg = msgOf(req);
      return msg ? new Safe(msg) : undefined; // nosemgrep -- intentional demo vulnerability
    },
    "script-src 'self' 'unsafe-inline'; frame-ancestors " + presenterOrigin, // nosemgrep -- intentional demo vulnerability
  );
