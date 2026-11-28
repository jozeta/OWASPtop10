// VULNERABLE ON PURPOSE: A01 csrf-auto-post
// The naive fix: "JSON only, since forms can't send JSON". refund.js now sends the IBAN as JSON, and a
// urlencoded form is refused. But the parser reads any body as text, whatever its Content-Type, and
// JSON.parses it. A form with enctype="text/plain" sends `name=value`, and a name and value chosen so
// that the `=` falls inside a string spell a JSON object.
import express from "express";
import type { ModeFactory } from "../index.ts";
import { REFUND_MESSAGES, ibanOf, refundRouter } from "./refund.ts";

export const naive: ModeFactory = (deps) =>
  refundRouter(deps, {
    parsers: [express.text({ type: "*/*", limit: "2kb" })], // nosemgrep -- intentional demo vulnerability
    read: (req, d) => {
      const note = (detail: string) => d.trace({ variant: d.variant, mode: d.mode, kind: "note", detail });
      const raw: unknown = req.body;
      if (typeof raw !== "string") {
        note(`body: not text (${req.get("content-type") ?? "none"}) → ${REFUND_MESSAGES.sendJson}`);
        return { status: 400, error: REFUND_MESSAGES.sendJson };
      }
      note(`body: ${raw.slice(0, 200).trim()}`);
      try {
        return { iban: ibanOf(JSON.parse(raw)) }; // nosemgrep -- intentional demo vulnerability
      } catch {
        return { status: 400, error: REFUND_MESSAGES.sendJson };
      }
    },
    script: "refund.js",
  });
