// The portal's Nordvik Ops · Logs (A09, P-F15): one store per process for the portal's A09 scopes, imported by the A09
// variants (their mode's logger and their `ops/logs` page) and by server.ts (the tests' reset hook). Lab plumbing,
// the same in every mode: a mode decides what it logs, never how a line is written.
import type { Request, Response } from "express";
import { OpsLog, opsLogPage } from "../../../../packages/ops-log/src/index.ts";
import { MODES } from "../../../../packages/trace/src/types.ts";

/** The portal's A09 lessons. */
export const A09_PORTAL_VARIANTS = ["secrets-in-logs"] as const;

/** The portal's Nordvik Ops · Logs: every A09 portal lesson's three scopes, `<variant>/<mode>`. */
export const ops = new OpsLog(A09_PORTAL_VARIANTS.flatMap((v) => MODES.map((m) => `${v}/${m}`)));

/** `GET ops/logs` for one lesson mode: the scope's page, never cached, and never logged itself. */
export function opsLogRoute(variant: string, mode: string, presenterOrigin: string) {
  const scope = `${variant}/${mode}`;
  ops.view(scope); // An unknown scope throws here, at mount, not at the first request.
  return (_req: Request, res: Response): void => {
    res.setHeader("cache-control", "no-store");
    res.type("html").send(opsLogPage({ source: "portal", presenterOrigin, view: ops.view(scope) }));
  };
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/** `POST /__test/a09/ops-log/reset` empties every A09 scope. Loopback only, like A04's hook: anyone else gets a plain 404. */
export function opsResetHook(req: Request, res: Response): void {
  if (!LOOPBACK.has(req.socket.remoteAddress ?? "")) {
    res.status(404).type("text").send("Not found");
    return;
  }
  ops.clear();
  res.type("text").send("ok");
}
