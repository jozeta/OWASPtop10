// Share links (A02 random-share-link lesson): "Share with your accountant" on an invoice makes a link
// anyone can open without signing in. The page, the store and the routes are ordinary code; where a
// token comes from (`next`) and how it is kept (`store.key`) is what a mode passes in. A token whose key
// already exists in the scope is drawn again (up to 5 times: a small token space collides), else 503.
import express from "express";
import type { Router } from "express";
import { sessionUserOf } from "../account.ts";
import type { Invoice, PortalNav } from "../views.ts";
import { notFoundPage } from "../views.ts";
import { traceSql } from "../trace.ts";
import { PORTAL_ORIGIN } from "../settings.ts";
import type { PortalDeps } from "../variants/index.ts";
import { baseOf, ownOriginOrNone } from "./http.ts";
import { invalidLinkView, shareBusyView, shareButton, shareLinkView, sharedInvoiceView } from "./views.ts";

export type TokenSource = () => string;

export interface ShareStore {
  /** What the table keeps for a token (the token itself, or a hash of it). */
  key(token: string): string;
  /** Links older than this many days stop working (default: they never do). */
  ttlDays?: number;
  /** Where the token came from, for the trace note: the V8 generator, `randomBytes(2)`, `randomBytes(16)`. */
  source?: string;
}

/** The invoices page's Share button (createPortal's `invoiceAction`). */
export const shareAction = (i: Invoice, nav: PortalNav) => shareButton(nav, i.number);

const NUMBER = /^NV-\d{4}-\d{4}$/;
/** What a token may look like when it is looked up (a mode's tokens are hex or base64url). */
const TOKEN = /^[A-Za-z0-9_-]{1,128}$/;
const DRAWS = 5;

const OWN_SQL = "SELECT id, number FROM invoices WHERE number = $1 AND customer_id = $2";
/** A scope holds at most this many links: the insert adds none past it (the answer is then the busy page). */
export const MAX_LINKS_PER_SCOPE = 500;
export const ADD_SQL = `INSERT INTO share_links (scope, token_key, invoice_id)
SELECT $1::varchar, $2::text, $3::int WHERE (SELECT count(*) FROM share_links WHERE scope = $1::varchar) < ${MAX_LINKS_PER_SCOPE}
ON CONFLICT DO NOTHING RETURNING token_key`;
const OPEN_SQL = `SELECT i.number, i.description, i.amount_sek, i.status, i.issued, c.full_name
  FROM share_links s JOIN invoices i ON i.id = s.invoice_id JOIN customers c ON c.id = i.customer_id
 WHERE s.scope = $1 AND s.token_key = $2 AND ($3::int IS NULL OR s.created > now() - make_interval(days => $3::int))`;

export function shareFeature(deps: PortalDeps, next: TokenSource, store: ShareStore): Router {
  const router = express.Router();
  const base = baseOf(deps);
  const scope = `${deps.variant}/${deps.mode}`;
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });

  router.post("/invoices/:number/share", async (req, res) => {
    const user = sessionUserOf(req);
    if (!user) return res.redirect(303, `${base}/login`);
    if (!ownOriginOrNone(req)) return res.status(403).type("text").send("Forbidden");
    const number = String(req.params["number"]);
    const nav: PortalNav = { base, user: { username: user.username, role: user.role } };
    const own = NUMBER.test(number) ? (await deps.db.query<{ id: number; number: string }>(OWN_SQL, [number, user.id])).rows[0] : undefined;
    if (!own) return res.status(404).type("html").setHeader("cache-control", "no-store").send(notFoundPage(nav));
    for (let draw = 0; draw < DRAWS; draw++) {
      const token = next();
      const key = store.key(token);
      traceSql(deps, ADD_SQL, [scope, key, own.id]);
      const added = await deps.db.query(ADD_SQL, [scope, key, own.id]);
      if (added.rowCount !== 1) continue;
      note(`share link from ${store.source ?? "a random source"}: ${token}`);
      return res.status(200).type("html").setHeader("cache-control", "no-store").send(shareLinkView(nav, { number: own.number, origin: PORTAL_ORIGIN, token }));
    }
    // No token in the answer: a refusal page carries none.
    res.status(503).type("html").setHeader("cache-control", "no-store").send(shareBusyView(nav));
  });

  router.get("/share/:token", async (req, res) => {
    const nav: PortalNav = { base };
    const token = String(req.params["token"]);
    const found = TOKEN.test(token) ? (await deps.db.query<Parameters<typeof sharedInvoiceView>[1]>(OPEN_SQL, [scope, store.key(token), store.ttlDays ?? null])).rows[0] : undefined;
    if (!found) return res.status(404).type("html").setHeader("cache-control", "no-store").send(invalidLinkView(nav));
    note(`share link opened: ${token} → ${String(found.number)}`);
    res.status(200).type("html").setHeader("cache-control", "no-store").send(sharedInvoiceView(nav, found));
  });
  return router;
}
