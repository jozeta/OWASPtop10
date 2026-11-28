// Fixed: the refund API takes only application/json, which another origin can send only after a CORS
// preflight the portal never grants; the request must come from the portal's exact Origin; and it must
// carry the session's CSRF token in an X-CSRF-Token header (compared in constant time), which
// refund.js reads from the page. None of it depends on SameSite, which can't tell two ports apart.
import express from "express";
import type { Request } from "express";
import { checkOrigin, sameToken } from "../../settings.ts";
import type { ModeFactory, PortalDeps } from "../index.ts";
import { REFUND_MESSAGES, ibanOf, refundRouter } from "./refund.ts";

/** Whether the request says it is JSON; a refusal is written as a trace note with the type it sent. */
function isJson(req: Request, d: PortalDeps): boolean {
  if (req.is("application/json")) return true;
  const type = req.get("content-type")?.split(";")[0]?.trim() || "none";
  d.trace({ variant: d.variant, mode: d.mode, kind: "note", detail: `content-type: ${type} → 415` });
  return false;
}

export const fixed: ModeFactory = (deps) =>
  refundRouter(deps, {
    parsers: [express.json({ limit: "2kb" })],
    read: (req, d, user) => {
      if (!isJson(req, d)) return { status: 415, error: REFUND_MESSAGES.sendJson };
      if (!checkOrigin(req, d)) return { status: 403, error: REFUND_MESSAGES.foreign };
      if (!sameToken(req.get("x-csrf-token") ?? "", user.csrf)) return { status: 403, error: REFUND_MESSAGES.expired };
      return { iban: ibanOf(req.body) };
    },
    script: "refund.js",
    token: true,
  });
