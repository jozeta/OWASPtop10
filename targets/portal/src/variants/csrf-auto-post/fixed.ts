// Fixed: the refund API takes only application/json, which another origin can send only after a CORS
// preflight the portal never grants; the request must come from the portal's exact Origin; and it must
// carry the session's CSRF token in an X-CSRF-Token header (compared in constant time), which
// refund.js reads from the page. None of it depends on SameSite, which can't tell two ports apart.
import express from "express";
import { checkOrigin, sameToken } from "../../settings.ts";
import type { ModeFactory } from "../index.ts";
import { REFUND_MESSAGES, ibanOf, refundRouter } from "./refund.ts";

export const fixed: ModeFactory = (deps) =>
  refundRouter(deps, {
    parsers: [express.json({ limit: "2kb" })],
    read: (req, d, user) => {
      if (!req.is("application/json")) return { status: 415, error: REFUND_MESSAGES.sendJson };
      if (!checkOrigin(req, d)) return { status: 403, error: REFUND_MESSAGES.foreign };
      if (!sameToken(req.get("x-csrf-token") ?? "", user.csrf)) return { status: 403, error: REFUND_MESSAGES.expired };
      return { iban: ibanOf(req.body) };
    },
    script: "refund.js",
    token: true,
  });
