import type { NextFunction, Response } from "express";
import { STATUS_CODES } from "node:http";

// The last error handler of the shop and the portal (lab plumbing, the same in every mode; one file, byte-identical
// in both targets, test/unit/target-error-answer.test.ts). Any error a route or the body parser passed on (a body over
// the limit, an unknown charset, a failed query) gets a plain answer with the status's own words, nothing of the
// error. It answers as Express's own final handler (finalhandler) does, except that it keeps the
// Content-Security-Policy set before it, and so the frame-ancestors, which finalhandler replaces with its own.

const statusOf = (err: unknown): number | undefined => {
  const e = (err ?? {}) as { status?: unknown; statusCode?: unknown };
  for (const given of [e.status, e.statusCode]) {
    if (typeof given === "number" && given >= 400 && given < 600) return given;
  }
  return undefined;
};

export function errorAnswer(err: unknown, res: Response, next: NextFunction, log: (err: unknown) => void = console.error): void {
  if (res.headersSent) return next(err);
  const own = statusOf(err);
  const status = own ?? 500;
  if (status >= 500) log(err);
  // A body's headers set before the error do not describe this answer.
  for (const name of ["Content-Encoding", "Content-Language", "Content-Range"]) res.removeHeader(name);
  // err.headers only with a status of its own (finalhandler's rule); never the CSP.
  const headers = own === undefined ? undefined : (err as { headers?: unknown }).headers;
  if (headers !== null && typeof headers === "object") {
    for (const [name, value] of Object.entries(headers)) {
      if (name.toLowerCase() === "content-security-policy" || (typeof value !== "string" && typeof value !== "number")) continue;
      try {
        res.setHeader(name, String(value));
      } catch {
        // An invalid header name or value is left out.
      }
    }
  }
  res.status(status).type("text").setHeader("cache-control", "no-store").send(STATUS_CODES[status] ?? "Error");
}
