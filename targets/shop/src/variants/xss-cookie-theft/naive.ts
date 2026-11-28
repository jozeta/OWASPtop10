// VULNERABLE ON PURPOSE: A03 xss-cookie-theft
// The naive fix makes the session cookie HttpOnly, so a script can no longer read it. The inbox
// still writes a message unencoded: the script runs as the admin and uses the session in place.
import type { ModeFactory } from "../index.ts";
import { Safe } from "../../views.ts";
import { supportRouter } from "./support.ts";

export const naive: ModeFactory = (deps) =>
  supportRouter(deps, (b) => new Safe(b), { // nosemgrep -- intentional demo vulnerability
    cookie: { httpOnly: true },
  });
