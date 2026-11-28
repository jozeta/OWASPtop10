// VULNERABLE ON PURPOSE: A03 xss-cookie-theft
// The Support inbox writes a message unencoded, and the session cookie is readable by script.
import type { ModeFactory } from "../index.ts";
import { Safe } from "../../views.ts";
import { supportRouter } from "./support.ts";

export const vulnerable: ModeFactory = (deps) =>
  supportRouter(deps, (b) => new Safe(b), { // nosemgrep -- intentional demo vulnerability
    cookie: { httpOnly: false }, // nosemgrep -- intentional demo vulnerability
  });
