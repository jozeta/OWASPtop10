// VULNERABLE ON PURPOSE: A01 open-redirect
// The naive fix allows only a path: `next` must start with `/`, and not with `//`, which would be
// another host. But browsers parse a backslash in an http URL as a slash, so `/\host/page` is
// `//host/page`: the attacker's look-alike again.
import type { ModeFactory } from "../index.ts";
import { redirectRouter } from "./redirect.ts";

export const naive: ModeFactory = (deps) =>
  redirectRouter(deps, (raw) => (raw.startsWith("/") && !raw.startsWith("//") ? raw : undefined)); // nosemgrep -- intentional demo vulnerability
