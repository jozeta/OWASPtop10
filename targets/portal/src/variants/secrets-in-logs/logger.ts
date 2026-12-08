// The secrets-in-logs lesson's plumbing (A09, R7), the same in every mode: the mode's portal with A04's emailed reset
// links (strong tokens, links from PORTAL_ORIGIN), a request logger in front of it, and the mode's Nordvik Ops · Logs.
// The logger reads each request once its answer has gone (`finish`, so the status is known) and hands it to the mode's
// `requestLine`; whatever line that returns is written to the mode's log. What a line holds is decided only in the mode
// files: this file never writes a URL, a body or a customer itself.
import { Router } from "express";
import type { Request } from "express";
import { ops, opsLogRoute } from "../../a09/ops.ts";
import { createPortal } from "../../account.ts";
import { presenterOrigin } from "../../views.ts";
import type { ModeFactory } from "../index.ts";
import { resetLinkRouter } from "../predictable-reset-token/reset-link.ts";
import { strongTokens } from "../reset-host-poisoning/tokens.ts";

/** One request as the logger saw it, for the mode's `requestLine`. */
export interface LoggedRequest {
  method: string;
  /** After the mode's base, query included (`/reset/choose?token=…`). */
  url: string;
  /** After the mode's base, without the query (`/reset/choose`). */
  path: string;
  /** The answer's status. */
  status: number;
  /** The form body's text fields, in the order the client sent them. */
  body: Readonly<Record<string, string>>;
  /** The signed-in customer, else the form's `customer` field, else none. */
  customer?: string;
}

/** A mode's line for one request, or null to write none. */
export type RequestLine = (r: LoggedRequest) => string | null;

/** The form body's text fields only (a repeated field arrives as a list and is left out), in their order. */
export function formOf(body: unknown): Record<string, string> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) if (typeof v === "string") out[k] = v;
  return out;
}

/** Who a request was for: the session's customer, else the name the form sent (a sign-in, a reset request), else none. */
export function loggedCustomer(signedIn: string | undefined, body: Readonly<Record<string, string>>): string | undefined {
  if (signedIn !== undefined) return signedIn;
  const typed = body["customer"];
  return typed === undefined || typed === "" ? undefined : typed;
}

/** The viewer's own pages are never logged (R3). */
export const skipped = (path: string): boolean => path === "/ops" || path.startsWith("/ops/");

/** A mode of the lesson: the portal with reset links, every request logged by `requestLine`, and the mode's `ops/logs`. */
export function loggedPortal(requestLine: RequestLine): ModeFactory {
  return (deps) => {
    const log = ops.logger(`${deps.variant}/${deps.mode}`, "portal");
    const portal = createPortal(deps, { builtin: { reset: false } });
    const report = (problem: string): void => {
      console.error(`${deps.variant}/${deps.mode}: ${problem}`);
      deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `ops log: ${problem}` });
    };
    const router = Router();
    router.get("/ops/logs", opsLogRoute(deps.variant, deps.mode, presenterOrigin));
    router.use((req: Request, res, next) => {
      // Read now: Express hands req.url and req.path back to the app's own values once the router is done (P-F3).
      const { method, url, path } = req;
      if (skipped(path)) return next();
      // Read-only: who the request's session belongs to, as the portal's gate admits it; nothing is created or changed.
      const signedIn = portal.admitted(req)?.username;
      res.once("finish", () => {
        // Logging never breaks a page: a mode that throws is reported, and the answer has gone already.
        try {
          const body = formOf(req.body);
          const customer = loggedCustomer(signedIn, body);
          const line = requestLine({ method, url, path, status: res.statusCode, body, ...(customer === undefined ? {} : { customer }) });
          if (line !== null) log.info("http", line);
        } catch (err) {
          report(`request not logged: ${err instanceof Error ? err.message : String(err)}`);
        }
      });
      next();
    });
    router.use(resetLinkRouter(deps, strongTokens, undefined, portal));
    return router;
  };
}
