// The pages of the predictable-reset-token lesson: "Forgot your password?" emails a link, and the link
// lets its holder choose a new password. Ordinary, safe plumbing every mode shares: the form gives one
// answer for a customer and a stranger (one statement either way, the mail after the answer, to the
// stored address only), at most three live links per customer in 15 minutes, a link is live for 15 minutes and used up in the same statement that checks
// it, a change through it ends the customer's other links, every answer to a dead or made-up token is the same page, and the link page sends no Referer.
// How the token is made, and what the database keeps of it, are the mode's `t`, so the diff shows them.
// A04's reset-host-poisoning reuses these pages with a strong token; its mode decides only where the link starts.
import { createHash, timingSafeEqual } from "node:crypto";
import type { Request, Response, Router } from "express";
import { MESSAGES, afterResponse, createPortal, endCredentials, field } from "../../account.ts";
import { sendMail } from "../../mailer.ts";
import { PORTAL_ORIGIN } from "../../settings.ts";
import { traceDbError, traceSql } from "../../trace.ts";
import { FIELD_SECRET, FIELD_USER, QUIET, html, portal as layout } from "../../views.ts";
import type { PortalNav } from "../../views.ts";
import type { Portal } from "../../account.ts";
import type { PortalDeps } from "../index.ts";

/** How a mode makes its reset tokens and what it stores of them. */
export interface ResetTokens {
  /** A new token for the customer who asked (the form's username, as typed). */
  issue(username: string): string;
  /** The value `reset_tokens.token` keeps for a new token. */
  store(token: string): string;
  /** The value to look a token from a link up by (the same mapping as `store`). */
  find: (token: string) => string;
}

/**
 * Where the mailed link starts (scheme, host and anything the mode lets before the mode's path), for the request that
 * asked. A07's lessons pass none: their links start with PORTAL_ORIGIN. A04's reset-host-poisoning passes its mode's.
 */
export type LinkOrigin = (req: Request) => string;

/** A link lives this long. */
const LINK_MINUTES = 15;
/** A token as a link may carry it: hex, an MD5's length up to a SHA-256's. Anything else is dead. */
const TOKEN = /^[0-9a-f]{32,64}$/;
export const SENT = "If that customer exists, we have emailed a link.";
export const INVALID = "This link is not valid or has expired.";

/** At most this many live links per customer and mode in LINK_MINUTES; past it, the same answer and no link. */
const LINK_REQUESTS = 3;
// One statement for a customer and a stranger alike: a stranger adds no row and returns none. The
// cap is part of the INSERT, so a full mailbox of links takes no separate check to race (parallel
// requests can still slip one or two past it).
const ISSUE_SQL = `WITH added AS (
INSERT INTO reset_tokens (scope, customer_id, token)
SELECT $1::varchar, c.id, $3 FROM customers c
 WHERE c.username = $2
   AND (SELECT count(*) FROM reset_tokens r
         WHERE r.scope = $1::varchar AND r.customer_id = c.id AND r.used_at IS NULL
           AND r.created_at > now() - interval '${LINK_MINUTES} minutes') < ${LINK_REQUESTS}
RETURNING customer_id)
SELECT c.username, c.email FROM added a JOIN customers c ON c.id = a.customer_id`;
const LIVE = `scope = $1 AND token = $2 AND used_at IS NULL AND created_at > now() - interval '${LINK_MINUTES} minutes'`;
const FIND_SQL = `SELECT token FROM reset_tokens WHERE ${LIVE} ORDER BY id DESC LIMIT 1`;
// Checking the link and using it up is one statement, so two requests with the same link change the
// password once.
const USE_SQL = `UPDATE reset_tokens SET used_at = now()
 WHERE id = (SELECT id FROM reset_tokens WHERE ${LIVE} ORDER BY id DESC LIMIT 1) AND used_at IS NULL
RETURNING customer_id, token`;
const PASSWORD_SQL = "UPDATE customers SET password_hash = crypt($2, gen_salt('bf', 8)) WHERE id = $1";
// A change through one link ends every other link of the customer in this mode.
const REVOKE_SQL = "UPDATE reset_tokens SET used_at = now() WHERE scope = $1 AND customer_id = $2 AND used_at IS NULL";
const USERNAME_SQL = "SELECT username FROM customers WHERE id = $1";

/**
 * A tag for a stored value in the trace: 8 hex digits of its SHA-256, never a piece of the value
 * itself (in Vulnerable and Naive that is the token, and 8 of its digits would check a guess offline).
 */
const short = (stored: string) => `#${createHash("sha256").update(stored, "utf8").digest("hex").slice(0, 8)}`;

const same = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** The token a request brings (`token` in the query or the form), when it has a token's shape. */
const tokenOf = (req: Request): string | undefined => {
  const q = req.query["token"];
  const v = req.method === "GET" ? (typeof q === "string" ? q : "") : field(req, "token");
  return TOKEN.test(v) ? v : undefined;
};

const askPage = (nav: PortalNav, notice?: string): string =>
  layout(
    "Reset your password",
    nav,
    html`<h1>Reset your password</h1>
${notice ? html`<p class="notice" role="status">${notice}</p>` : html`<p class="muted">We email a link to the address on your account. It is valid for ${LINK_MINUTES} minutes.</p>`}
<form method="post" action="reset" class="row-form" autocomplete="off">
<label>Customer name<input name="${FIELD_USER}" ${QUIET} required></label>
<button type="submit">Send link</button>
</form>`,
  );

const choosePage = (nav: PortalNav, token: string, message?: string): string =>
  layout(
    "Choose a new password",
    nav,
    html`<h1>Choose a new password</h1>
${message ? html`<p class="alert" role="alert">${message}</p>` : html`<p class="muted">Anyone signed in with your old password will be signed out.</p>`}
<form method="post" action="choose" class="row-form" autocomplete="off">
<input type="hidden" name="token" value="${token}">
<label>New password<input name="${FIELD_SECRET}" type="text" class="masked" ${QUIET} required></label>
<button type="submit">Change password</button>
</form>`,
  );

const invalidPage = (nav: PortalNav): string =>
  layout(
    "Reset your password",
    nav,
    html`<h1>Reset your password</h1>
<p class="alert" role="alert">${INVALID}</p>
<p class="actions"><a class="button" href="${nav.base}/reset">Ask for a new link</a><a href="${nav.base}/login">Sign in</a></p>`,
  );

// Not resetPage's "done": its links are relative to /reset, and this page is at /reset/choose.
const donePage = (nav: PortalNav): string =>
  layout(
    "Reset your password",
    nav,
    html`<h1>Reset your password</h1>
<p class="notice" role="status">Your password has been changed. Anyone signed in with the old one has been signed out.</p>
<p><a class="button" href="${nav.base}/login">Sign in</a></p>`,
  );

/**
 * One mode's portal with emailed reset links made by `t`, starting with `linkOrigin` (default: the portal's own).
 * `portal`, when given, is the mode's portal to mount the pages on (A09 secrets-in-logs keeps it to read who is signed
 * in for its request log); it must be made with `builtin: { reset: false }`, as the default is.
 */
export function resetLinkRouter(deps: PortalDeps, t: ResetTokens, linkOrigin: LinkOrigin = () => PORTAL_ORIGIN, portal: Portal = createPortal(deps, { builtin: { reset: false } })): Router {
  const { db } = deps;
  const scope = `${deps.variant}/${deps.mode}`;
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });
  const { router, base, sessions, nav, send } = portal;
  /** The link page names a token in its address: send no Referer from it. */
  const sendLinkPage = (res: Response, body: string) => {
    res.setHeader("referrer-policy", "no-referrer");
    send(res, body);
  };

  /** The live row for a link's token, compared by its stored value in constant time. */
  const live = async (token: string | undefined): Promise<boolean> => {
    if (!token) return false;
    const key = t.find(token);
    const { rows } = await db.query<{ token: string }>(FIND_SQL, [scope, key]);
    return rows[0] !== undefined && same(rows[0].token, key);
  };

  router.get("/reset", (req, res) => {
    send(res, askPage(nav(req)));
  });

  router.post("/reset", async (req, res) => {
    const username = field(req, FIELD_USER).trim();
    const origin = linkOrigin(req);
    try {
      const token = t.issue(username);
      const stored = t.store(token);
      traceSql(deps, ISSUE_SQL, [scope, username, short(stored)]);
      const { rows } = await db.query<{ username: string; email: string }>(ISSUE_SQL, [scope, username, stored]);
      const added = rows[0];
      if (added) {
        // The mail goes after the answer (or once the client left), so a customer's answer takes no
        // longer than a stranger's.
        afterResponse(res, () => {
          note(`reset link issued for ${added.username} (stored ${short(stored)})${origin === PORTAL_ORIGIN ? "" : `, mailed as ${origin}${base}/reset/choose?token=…`}`);
          void sendMail(deps, {
            to: added.email,
            subject: "Reset your Nordvik password",
            text: `Someone asked to reset the password of ${added.username}. To choose a new one, open ${origin}${base}/reset/choose?token=${token} within ${LINK_MINUTES} minutes. If it was not you, ignore this email.`,
          });
        });
      }
    } catch (err) {
      traceDbError(deps, err);
    }
    send(res, askPage(nav(req), SENT));
  });

  router.get("/reset/choose", async (req, res) => {
    const token = tokenOf(req);
    try {
      if (token && (await live(token))) return sendLinkPage(res, choosePage(nav(req), token));
    } catch (err) {
      traceDbError(deps, err);
    }
    sendLinkPage(res, invalidPage(nav(req)));
  });

  router.post("/reset/choose", async (req, res) => {
    const token = tokenOf(req);
    const secret = field(req, FIELD_SECRET);
    try {
      if (token && !secret && (await live(token))) return sendLinkPage(res, choosePage(nav(req), token, "Choose a new password."));
      if (token && secret) {
        const key = t.find(token);
        const { rows } = await db.query<{ customer_id: number; token: string }>(USE_SQL, [scope, key]);
        const used = rows[0];
        if (used && same(used.token, key)) {
          await db.query(PASSWORD_SQL, [used.customer_id, secret]);
          await db.query(REVOKE_SQL, [scope, used.customer_id]);
          // A new password ends every session signed in with the old one, and every remember-me token.
          try {
            await endCredentials(deps, sessions, used.customer_id);
          } catch (err) {
            traceDbError(deps, err);
            return send(res, choosePage(nav(req), token, MESSAGES.failed), 500);
          }
          const who = (await db.query<{ username: string }>(USERNAME_SQL, [used.customer_id])).rows[0]?.username ?? "a customer";
          note(`password changed for ${who} through a reset link`);
          return send(res, donePage(nav(req)));
        }
      }
    } catch (err) {
      traceDbError(deps, err);
    }
    sendLinkPage(res, invalidPage(nav(req)));
  });

  return router;
}
