import type { NextFunction, Request, Response } from "express";
import type { Config } from "./config.ts";

/**
 * Security headers for every public response. frame-src lists exactly the framed origins: the three
 * targets, the attacker terminal and Fjordpost Mail (a victim-mail fence opens a mailbox in the
 * Victim pane), plus the collector's attacker pages (A01: the CSRF decoys and the phishing look-alike
 * open in the Victim pane; D2: the out-of-band callbacks of a mode, /loot/oob/). Those are listed by path, never the collector's whole
 * origin, so a frame can't be pointed at its loot page or log. CSP ignores a source's path once a
 * request has been redirected, so the gateway's `frame-ancestors 'none'` on every other collector
 * path is the lock that holds after a redirect.
 */
export function securityHeaders(config: Config) {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    `frame-src ${[
      config.origins.shop,
      config.origins.portal,
      config.origins.intranet,
      config.origins.terminal,
      config.origins.mail,
      `${config.origins.collector}/csrf/`,
      `${config.origins.collector}/phish/`,
      // D2: the out-of-band callbacks of a mode (/loot/oob/<mode>), its own prefix: never /loot/ as a whole.
      `${config.origins.collector}/loot/oob/`,
      // The guided stage's Victim stills (snapshot.ts), by path: nothing else of the presenter's own origin.
      `${config.presenterOrigin}/api/snapshot/`,
    ].join(" ")}`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; ");
  return (_req: Request, res: Response, next: NextFunction): void => {
    res.setHeader("Content-Security-Policy", csp);
    res.setHeader("X-Content-Type-Options", "nosniff");
    // same-origin, not no-referrer: with no-referrer, Fetch-spec browsers (Firefox) send `Origin: null`
    // on same-origin POSTs, which requirePresenterOrigin refuses. Other origins still get no referrer.
    res.setHeader("Referrer-Policy", "same-origin");
    next();
  };
}

/**
 * A lesson diagram's policy (`/img/diagrams/`). Lessons show them as `<img>`, which runs nothing; this
 * covers the file opened as a document: no script, no fetch, no styles, sandboxed, and never framed.
 */
export const DIAGRAM_CSP = "default-src 'none'; sandbox; frame-ancestors 'none'";

export function diagramHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader("Content-Security-Policy", DIAGRAM_CSP);
  next();
}

/**
 * For a GET only the presenter's own page may make: the browser's Fetch Metadata must say same-origin,
 * with the request's destination `dest` (`iframe` for a still's frame, `empty` for the page's fetch). A
 * request without them (an old browser, a script outside a browser) is refused, as is one from a target
 * page (same-site, not same-origin) or another site.
 */
export function sameOriginOnly(dest: "iframe" | "empty") {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.get("sec-fetch-site") !== "same-origin" || req.get("sec-fetch-dest") !== dest) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    next();
  };
}

/** CSRF guard: the request must come from the presenter page itself. Targets share the host, so same-site is not enough. */
export function requirePresenterOrigin(config: Config) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.get("origin") !== config.presenterOrigin) {
      res.status(403).json({ error: "forbidden origin" });
      return;
    }
    if (!req.is("json")) {
      res.status(415).json({ error: "expected application/json" });
      return;
    }
    next();
  };
}
