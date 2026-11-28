// VULNERABLE ON PURPOSE: A07 credential-stuffing
// The sign-in checks the username and password and nothing else: no limit, no second factor, no check
// of the password against known breaches. A list of pairs leaked by another site, replayed as fast as
// the portal answers, signs in every customer who used the same password here.
import type { ModeFactory } from "../index.ts";
import { stuffingRouter } from "./stuffing.ts";

export const vulnerable: ModeFactory = (deps) => stuffingRouter(deps, {}).router; // nosemgrep -- intentional demo vulnerability
