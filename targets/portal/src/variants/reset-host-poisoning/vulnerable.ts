// VULNERABLE ON PURPOSE: A04 reset-host-poisoning
// The reset mail's link starts with whatever host the request names: X-Forwarded-Host, else Host. Anyone who can reach
// the portal asks for Erik's reset with their own server in that header, and Nordvik mails Erik a genuine message whose
// link carries his token to the attacker.
import type { ModeFactory } from "../index.ts";
import { resetLinkRouter } from "../predictable-reset-token/reset-link.ts";
import type { LinkOrigin } from "../predictable-reset-token/reset-link.ts";
import { PORTAL_ORIGIN } from "../../settings.ts";
import { strongTokens } from "./tokens.ts";

export const linkOrigin: LinkOrigin = (req) => `http://${req.get("x-forwarded-host") ?? req.get("host") ?? new URL(PORTAL_ORIGIN).host}`; // nosemgrep -- intentional demo vulnerability

export const vulnerable: ModeFactory = (deps) => resetLinkRouter(deps, strongTokens, linkOrigin);
