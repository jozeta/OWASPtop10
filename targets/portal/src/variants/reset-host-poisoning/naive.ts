// VULNERABLE ON PURPOSE: A04 reset-host-poisoning
// The header counts only when it starts with the portal's own host, else the link starts with PORTAL_ORIGIN. Bypass:
// `127.0.0.1:8082@127.0.0.1:8091/…` starts with the portal's host, and in a URL everything before "@" is a user name.
import type { ModeFactory } from "../index.ts";
import { resetLinkRouter } from "../predictable-reset-token/reset-link.ts";
import type { LinkOrigin } from "../predictable-reset-token/reset-link.ts";
import { PORTAL_ORIGIN } from "../../settings.ts";
import { strongTokens } from "./tokens.ts";

export const linkOrigin: LinkOrigin = (req) => {
  const host = req.get("x-forwarded-host") ?? req.get("host") ?? "";
  return host.startsWith(new URL(PORTAL_ORIGIN).host) ? `http://${host}` : PORTAL_ORIGIN; // nosemgrep -- intentional demo vulnerability
};

export const naive: ModeFactory = (deps) => resetLinkRouter(deps, strongTokens, linkOrigin);
