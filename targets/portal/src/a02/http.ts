// Small request helpers the A02 pages share. Ordinary, safe code.
import type { Request } from "express";
import { PORTAL_ORIGIN } from "../settings.ts";

/** One cookie's value from the request's Cookie header (the first with that name), or undefined. Not decoded. */
export function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

/**
 * Whether a request that changes something may go on: a browser sends an `Origin` on every POST, and it
 * must be the portal's own. Fixed refuses a request with none; Vulnerable and Naive let one through (curl,
 * a test), since it is not a browser's cross-site POST.
 */
export function ownOriginOrNone(req: Request, deps: { mode: string }): boolean {
  const origin = req.get("origin");
  return origin === PORTAL_ORIGIN || (origin === undefined && deps.mode !== "fixed");
}

/** The mode's base (`/v/<variant>/<mode>`): where its cookies and links live. */
export const baseOf = (deps: { variant: string; mode: string }): string => `/v/${deps.variant}/${deps.mode}`;
