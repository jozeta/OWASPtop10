// VULNERABLE ON PURPOSE: A03 xss-keylogger
// The sign-in page prints the link's `msg` above the form unencoded, so a link can add a script.
import type { ModeFactory } from "../index.ts";
import { Safe } from "../../views.ts";
import { keyloggerRouter, msgOf } from "./notice.ts";

export const vulnerable: ModeFactory = (deps) =>
  keyloggerRouter(deps, (req) => {
    const msg = msgOf(req);
    return msg ? new Safe(msg) : undefined; // nosemgrep -- intentional demo vulnerability
  });
