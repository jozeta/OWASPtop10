// The A10 (Server-Side Request Forgery) lessons on the portal: eight variants on four features. The
// portal's pages are the same in every mode; each lesson's flaw is in the fetch worker's mode files.
import type { Request, RequestHandler } from "express";
import type { Mode } from "../../../../packages/trace/src/types.ts";
import type { ModeFactory } from "../variants/index.ts";
import { resetA10Stores, ssrfFeature } from "./features.ts";

export { resetA10Stores };

const all = (factory: ModeFactory): Partial<Record<Mode, ModeFactory>> => ({ vulnerable: factory, naive: factory, fixed: factory });

export const A10_VARIANTS: Record<string, Partial<Record<Mode, ModeFactory>>> = {
  "ssrf-link-preview": all(ssrfFeature("preview")),
  "ssrf-cloud-metadata": all(ssrfFeature("logo")),
  "ssrf-port-scan": all(ssrfFeature("webhook")),
  "ssrf-blind-callback": all(ssrfFeature("import")),
  "ssrf-ip-encoding": all(ssrfFeature("preview")),
  "ssrf-redirect": all(ssrfFeature("preview")),
  "ssrf-file-read": all(ssrfFeature("logo")),
  "ssrf-gopher-redis": all(ssrfFeature("webhook")),
};

/** The peer's own socket address is the portal's loopback: never a header, never the gateway or a backend host. */
export const fromLoopback = (req: Request): boolean => /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress ?? "");

/**
 * `POST /__test/a10/reset`: empties the stored logos of every A10 mode (the tests' reset between
 * cases). It answers only a request that comes in on the portal's own loopback, that is a
 * `compose exec` inside the container; anything else, the gateway's included, gets the portal's 404.
 */
export const a10ResetHook: RequestHandler = (req, res, next) => {
  if (!fromLoopback(req)) return next();
  resetA10Stores();
  res.type("text").send("ok");
};
