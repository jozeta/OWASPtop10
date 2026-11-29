// The pages and plumbing of the cleartext-login lesson (A02): the portal as the hotel's guests reach it,
// by its own name (portal.nordvik.example) on :80 and :443, plus the lesson's Overview page. Ordinary,
// safe code. What each mode decides is the policy it passes in, in its mode file: where the sign-in form
// posts, whether plain HTTP is turned away, whether HSTS is sent and whether the session cookie is Secure.
// Requests that arrive through the gateway (the Victim pane, http://127.0.0.1:8082) are the lab's own
// channel, not the hotel's network: they are never redirected and their pages stay on their own address.
import express from "express";
import type { Request, RequestHandler, Router } from "express";
import { createPortal } from "../../account.ts";
import { SESSION_COOKIE, tokenOf } from "../../session.ts";
import type { SessionTransport } from "../../session.ts";
import { html, invoicesTable, portal } from "../../views.ts";
import type { Invoice } from "../../views.ts";
import type { PortalDeps } from "../index.ts";

/** What a mode decides about the transport; the mode files hold these values. */
export interface TransportPolicy {
  /** Where the sign-in form posts when the page came over the Wi-Fi: its own address (`http`) or the HTTPS origin. */
  formAction: "http" | "https";
  /** Whether a plain HTTP request on the Wi-Fi is answered with a redirect (GET) or a refusal (anything else) before it is read. */
  redirectToHttps: boolean;
  /** The Strict-Transport-Security header of HTTPS responses, or false for none. */
  hsts: string | false;
  cookie: { secure: boolean };
}

/** The portal's name on the hotel's network, and the only host a redirect or form action ever names. */
export const WIFI_HOST = "portal.nordvik.example";
/** The ports the hotel's guests use: HTTP and HTTPS (the portal's second face; the gateway reaches :3000). */
export const WIFI_PORTS: readonly number[] = [80, 443];
/** The ports that count as the hotel's network; a function so a test can stand in a free port. */
export type WifiPorts = () => readonly number[];

const onWifi = (req: Request, ports: WifiPorts): boolean => ports().includes(req.socket.localPort ?? -1);
const encrypted = (req: Request): boolean => "encrypted" in req.socket && req.socket.encrypted === true;

/**
 * The hotel network's answer to a request, before anything reads its body: HSTS on HTTPS responses; on
 * plain HTTP, when the policy asks for it, a 308 to the same path on HTTPS (GET, HEAD) or a 403 (anything
 * else, so a form posted over HTTP is refused, not processed). Requests that did not come over the Wi-Fi pass.
 */
export function transportGuard(policy: TransportPolicy, ports: WifiPorts = () => WIFI_PORTS): RequestHandler {
  return (req, res, next) => {
    if (!onWifi(req, ports)) return next();
    if (encrypted(req)) {
      if (policy.hsts) res.setHeader("Strict-Transport-Security", policy.hsts);
      return next();
    }
    if (!policy.redirectToHttps) return next();
    if (req.method === "GET" || req.method === "HEAD") {
      // The path only: the host is the portal's own name, never the request's.
      const url = new URL(req.originalUrl, "http://placeholder.invalid");
      res.redirect(308, `https://${WIFI_HOST}${url.pathname}${url.search}`);
      return;
    }
    res.status(403).type("text").send("This portal is served over HTTPS only.");
  };
}

/** The session cookie, scoped to the mode's path as every portal cookie is; `Secure` when the policy says so. */
function sessionTransport(policy: TransportPolicy): SessionTransport {
  const attributes = (base: string) => ({ path: `${base}/`, httpOnly: true, sameSite: "lax" as const, ...(policy.cookie.secure ? { secure: true } : {}) });
  return {
    read: tokenOf,
    write: (res, base, token) => void res.cookie(SESSION_COOKIE, token, attributes(base)),
    clear: (res, base) => void res.clearCookie(SESSION_COOKIE, attributes(base)),
  };
}

const INVOICES_SQL = "SELECT id, number, description, amount_sek, status, issued FROM invoices WHERE customer_id = $1 ORDER BY issued DESC, id DESC LIMIT 6";
const NAME_SQL = "SELECT full_name FROM customers WHERE id = $1";

/** A mode's portal: the shared sign-in, the Overview as the sign-in's landing page, and the policy's transport rules. */
export function transportPortal(deps: PortalDeps, policy: TransportPolicy, ports: WifiPorts = () => WIFI_PORTS): Router {
  const base = `/v/${deps.variant}/${deps.mode}`;
  const p = createPortal(deps, {
    links: [{ href: "/overview", label: "Overview" }],
    transport: sessionTransport(policy),
    // The sign-in form posts to the HTTPS origin when the policy says so, whatever the page itself came over.
    loginAction: (req) => (policy.formAction === "https" && onWifi(req, ports) ? `https://${WIFI_HOST}${base}/login` : undefined),
    // Customers land on the Overview. Where only the sign-in went to HTTPS and nothing turns plain HTTP away,
    // the rest of the portal is HTTP: the sign-in sends the browser back to it, with the cookie.
    loginNext: (req, _next, landing) => {
      if (landing === "admin") return landing;
      return policy.formAction === "https" && !policy.redirectToHttps && onWifi(req, ports) ? `http://${WIFI_HOST}${base}/overview` : "overview";
    },
  });
  const router = express.Router();
  router.use(transportGuard(policy, ports));
  router.post("/login", (req, _res, next) => {
    if (onWifi(req, ports) && !encrypted(req)) {
      const peer = (req.socket.remoteAddress ?? "unknown").replace(/^::ffff:/, "");
      deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `sign-in over plain HTTP from ${peer}` });
    }
    next();
  });
  router.use(p.router);

  p.router.get("/overview", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const name = (await deps.db.query<{ full_name: string }>(NAME_SQL, [user.id])).rows[0]?.full_name ?? user.username;
    const { rows } = await deps.db.query<Invoice>(INVOICES_SQL, [user.id]);
    p.send(
      res,
      portal(
        "Overview",
        p.nav(req),
        html`<div class="head-row"><h1>Welcome back, ${name.split(" ")[0] ?? name}</h1>
<form method="post" action="${p.base}/logout"><button type="submit" class="secondary">Sign out</button></form></div>
<section class="widget" aria-labelledby="latest-heading"><h2 id="latest-heading">Latest invoices</h2>
${rows.length ? invoicesTable(rows, {}) : html`<p class="muted">No invoices yet.</p>`}</section>
<p class="actions"><a href="${p.base}/invoices">All invoices</a></p>`,
        { customer: user.id },
      ),
    );
  });
  return router;
}
