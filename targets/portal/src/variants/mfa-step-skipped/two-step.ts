// The pages of the mfa-step-skipped lesson: the password, then a six-digit code the portal emails,
// plus the Account page (A01's, where refunds go). Ordinary, safe plumbing every mode shares: a new
// code per sign-in, five guesses per code (counted in the UPDATE that reads it), a timingSafeEqual
// compare, the code read from the form's `code` field only, a request without a pending sign-in never
// answering 303, and the right code used up at once. What a mode decides is the `m` it passes: where a
// pending sign-in lives (`pending`: a session marked "code pending", or a separate record and no
// session at all), which pages admit it (`gate`) and whether new codes per customer are capped
// (`capCodes`), so the diff shows them.
import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import express from "express";
import type { NextFunction, Request, Response, Router } from "express";
import { MESSAGES, createPortal, field, scopeOf } from "../../account.ts";
import type { Gate } from "../../account.ts";
import { CAPPED, MFA_MINUTES, codePage, issueCappedCode, issueCode, mailCode, maskEmail } from "../../mfa.ts";
import { accountPage, loadSettings } from "../../settings.ts";
import type { SessionUser } from "../../session.ts";
import { traceDbError, traceSql } from "../../trace.ts";
import { FIELD_CODE, loginPage } from "../../views.ts";
import type { PortalDeps } from "../index.ts";

const DIGITS = 6;
const ATTEMPTS = 5;
const WRONG = "That code is wrong.";
const TOO_MANY = "Too many wrong codes. Sign in again.";
const ENDED = "Your sign-in has ended. Sign in again.";

/** The cookie of a pending sign-in when the mode keeps it apart from the sessions (`pending: false`). */
export const PENDING_COOKIE = "nordvik_portal_pending";
const TOKEN = /^[0-9a-f]{64}$/;
/** Pending sign-ins kept at once; the oldest goes first, so memory stays bounded. */
const PENDING_MAX = 1000;

const EMAIL_SQL = "SELECT email FROM customers WHERE id = $1";
// Only the newest live code counts, and every check of it uses up one guess before it is compared.
const CHECK_SQL = `UPDATE mfa_codes SET attempts = attempts + 1
 WHERE id = (SELECT id FROM mfa_codes WHERE scope = $1 AND customer_id = $2 AND used_at IS NULL
               AND created_at > now() - interval '${MFA_MINUTES} minutes' ORDER BY id DESC LIMIT 1)
   AND attempts < ${ATTEMPTS}
RETURNING id, code`;
const USE_SQL = "UPDATE mfa_codes SET used_at = now() WHERE id = $1 AND used_at IS NULL";

const same = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Public pages: everything else is a signed-in page, which a pending sign-in may not see. */
const PUBLIC = ["/", "/login", "/login/code", "/reset", "/logout"];

/** A pending sign-in: whose it is, and how to end it. */
interface Pending {
  user: Omit<SessionUser, "csrf" | "stage">;
  /** Ends this pending sign-in (too many wrong codes, or the code was right). */
  end(res: Response): void;
}

/**
 * One mode's portal with the two-step sign-in. `pending: true` starts a session marked "code pending"
 * at the password and lets `gate` decide which pages take it; `pending: false` keeps a separate
 * pending record (its own cookie) and starts the session only after the code. `capCodes` allows at
 * most three codes per customer in 15 minutes (issueCappedCode); past it, the sign-in is refused.
 */
export function twoStepRouter(deps: PortalDeps, m: { gate: Gate | undefined; pending: boolean; capCodes?: boolean }): Router {
  const records = new Map<string, { user: Pending["user"]; until: number }>();
  const readPending = (req: Request): string | undefined => {
    for (const part of (req.headers.cookie ?? "").split(";")) {
      const [name, ...rest] = part.trim().split("=");
      if (name === PENDING_COOKIE) {
        const t = rest.join("=");
        return TOKEN.test(t) ? t : undefined;
      }
    }
    return undefined;
  };

  const portal = createPortal(deps, {
    links: [{ href: "/account", label: "Account" }],
    ...(m.gate ? { gate: m.gate } : {}),
    signIn: async (_req, res, kit) => {
      const user = await kit.check();
      if (!user) return kit.refuse(MESSAGES.invalid);
      const code = String(randomInt(0, 10 ** DIGITS)).padStart(DIGITS, "0");
      if (!m.capCodes) await issueCode(deps, user, code);
      else if (await issueCappedCode(deps, user, code)) await mailCode(deps, user, code);
      else return kit.refuse(CAPPED);
      if (m.pending) {
        kit.start(user, { stage: "code" });
      } else {
        const t = randomBytes(32).toString("hex");
        records.set(t, { user: { id: user.id, username: user.username, role: user.role }, until: Date.now() + MFA_MINUTES * 60_000 });
        if (records.size > PENDING_MAX) records.delete(records.keys().next().value!);
        res.cookie(PENDING_COOKIE, t, { path: kit.base, httpOnly: true, sameSite: "lax" });
        deps.trace({ variant: deps.variant, mode: deps.mode, kind: "session", detail: `sign-in code pending for ${user.username}, no session yet` });
      }
      res.redirect(303, "login/code");
    },
  });
  const { router, base, sessions, transport, nav, send } = portal;

  /** The request's pending sign-in, if any. */
  const pendingOf = (req: Request): Pending | undefined => {
    if (m.pending) {
      const token = portal.token(req);
      const user = sessions.get(token);
      if (!token || user?.stage !== "code") return undefined;
      return { user, end: () => sessions.destroy(token) };
    }
    const t = readPending(req);
    const r = t ? records.get(t) : undefined;
    if (!t || !r) return undefined;
    if (r.until < Date.now()) {
      records.delete(t);
      return undefined;
    }
    return {
      user: r.user,
      end: (res) => {
        records.delete(t);
        res.clearCookie(PENDING_COOKIE, { path: base, httpOnly: true, sameSite: "lax" });
      },
    };
  };

  const masked = async (id: number) => maskEmail((await deps.db.query<{ email: string }>(EMAIL_SQL, [id])).rows[0]?.email ?? "");

  router.get("/login/code", async (req, res) => {
    const p = pendingOf(req);
    if (!p) return res.redirect(303, `${base}/login`);
    try {
      send(res, codePage(nav(req), { masked: await masked(p.user.id), digits: DIGITS }));
    } catch (err) {
      traceDbError(deps, err);
      send(res, loginPage(nav(req), MESSAGES.failed));
    }
  });

  router.post("/login/code", async (req, res) => {
    const p = pendingOf(req);
    // Never a redirect here: a 303 means the code was right.
    if (!p) return send(res, loginPage(nav(req), ENDED));
    const { user } = p;
    try {
      const shown = await masked(user.id);
      const params = [scopeOf(deps), user.id];
      traceSql(deps, CHECK_SQL, params);
      const row = (await deps.db.query<{ id: number; code: string }>(CHECK_SQL, params)).rows[0];
      if (!row) {
        p.end(res);
        return send(res, codePage(nav(req), { masked: shown, digits: DIGITS, message: TOO_MANY, form: false }));
      }
      if (!same(row.code, field(req, FIELD_CODE).trim())) {
        return send(res, codePage(nav(req), { masked: shown, digits: DIGITS, message: WRONG }));
      }
      traceSql(deps, USE_SQL, [row.id]);
      if ((await deps.db.query(USE_SQL, [row.id])).rowCount !== 1) {
        p.end(res);
        return send(res, codePage(nav(req), { masked: shown, digits: DIGITS, message: TOO_MANY, form: false }));
      }
      if (m.pending) {
        const token = portal.token(req)!;
        sessions.promote(token);
      } else {
        p.end(res);
        transport.write(res, base, sessions.create(user));
      }
      deps.trace({ variant: deps.variant, mode: deps.mode, kind: "session", detail: `sign-in code accepted for ${user.username}` });
      res.redirect(303, `${base}/${user.role === "admin" ? "admin" : "invoices"}`);
    } catch (err) {
      traceDbError(deps, err);
      if (!res.headersSent) send(res, loginPage(nav(req), MESSAGES.failed));
    }
  });

  router.get("/account", async (req, res) => {
    const user = portal.signedIn(req, res);
    if (!user) return;
    send(res, accountPage(nav(req), await loadSettings(deps, user.id), {}));
  });

  // A signed-in page that refuses a code-pending session sends it back to the code, not to the
  // password. (A separate pending record is no session: the pages send it to sign in.)
  const outer = express.Router();
  outer.use((req: Request, res: Response, next: NextFunction) => {
    if (m.pending && !PUBLIC.includes(req.path) && pendingOf(req) && !portal.admitted(req)) return res.redirect(303, `${base}/login/code`);
    next();
  });
  outer.use(router);
  return outer;
}
