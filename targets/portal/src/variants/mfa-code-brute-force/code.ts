// The pages of the mfa-code-brute-force lesson: after the password, the portal asks for the code it
// emailed. Ordinary, safe plumbing every mode shares: the code page needs a session whose code is
// still pending (the default gate keeps that session out of every signed-in page), the code is read
// from the form's `code` field only, a request without a pending sign-in never answers 303, and the
// right code promotes the session and lands. How many digits, which code a sign-in gets and how
// guesses are counted are the mode's `m`, so the diff shows them.
import type { Request, Response, Router } from "express";
import { createPortal, field } from "../../account.ts";
import type { PortalUser, SignIn, SignInKit } from "../../account.ts";
import { codePage, maskEmail } from "../../mfa.ts";
import type { SessionUser, Sessions } from "../../session.ts";
import { traceDbError, traceSql } from "../../trace.ts";
import { FIELD_CODE, loginPage } from "../../views.ts";
import type { PortalDeps } from "../index.ts";

export const WRONG = "That code is wrong.";
export const TOO_MANY = "Too many wrong codes. Sign in again.";
const ENDED = "Your sign-in has ended. Sign in again.";
const FAILED = "Something went wrong. Please try again.";

export interface CodeContext {
  deps: PortalDeps;
  sessions: Sessions;
  /** The pending session's token. */
  token: string;
  /** The pending session's customer. */
  user: SessionUser;
  /** The form's `code` field, trimmed. */
  code: string;
  /** The code was right: promotes the session and lands, or (the sign-in ended meanwhile) says so. */
  done(): void;
  /** Answers with the code page and `message`; `form: false` leaves out the form (a "Sign in again" link). */
  refuse(message: string, opts?: { form?: boolean }): void;
}
export type CheckCode = (req: Request, res: Response, ctx: CodeContext) => Promise<void>;

const EMAIL_SQL = "SELECT email FROM customers WHERE id = $1";
const USE_SQL = "UPDATE mfa_codes SET used_at = now() WHERE id = $1 AND used_at IS NULL";

/** Uses a code up; false when another request already did. */
export async function useCode(deps: PortalDeps, id: number): Promise<boolean> {
  traceSql(deps, USE_SQL, [id]);
  return (await deps.db.query(USE_SQL, [id])).rowCount === 1;
}

/** The password was right and a code is on its way: a pending session, and the code page. */
export function askForCode(kit: SignInKit, res: Response, user: PortalUser): void {
  kit.start(user, { stage: "code" });
  res.redirect(303, "login/code");
}

/** One mode's portal whose sign-in asks for an emailed code (`m.signIn` sends it, `m.check` checks it). */
export function codeRouter(deps: PortalDeps, m: { signIn: SignIn; check: CheckCode; digits: number }): Router {
  const portal = createPortal(deps, { signIn: m.signIn });
  const { router, base, sessions, nav, send } = portal;

  /** The request's session, when its sign-in code is still pending. */
  const pending = (req: Request): { token: string; user: SessionUser } | undefined => {
    const token = portal.token(req);
    const user = sessions.get(token);
    return token && user?.stage === "code" ? { token, user } : undefined;
  };
  const masked = async (id: number) => maskEmail((await deps.db.query<{ email: string }>(EMAIL_SQL, [id])).rows[0]?.email ?? "");

  router.get("/login/code", async (req, res) => {
    const p = pending(req);
    if (!p) return res.redirect(303, `${base}/login`);
    try {
      send(res, codePage(nav(req), { masked: await masked(p.user.id), digits: m.digits }));
    } catch (err) {
      traceDbError(deps, err);
      send(res, loginPage(nav(req), FAILED));
    }
  });

  router.post("/login/code", async (req, res) => {
    const p = pending(req);
    // Never a redirect here: a 303 means the code was right.
    if (!p) return send(res, loginPage(nav(req), ENDED));
    const { token, user } = p;
    try {
      const shown = await masked(user.id);
      await m.check(req, res, {
        deps,
        sessions,
        token,
        user,
        code: field(req, FIELD_CODE).trim(),
        done() {
          // A parallel guess may have ended this sign-in while the right one was being checked.
          if (sessions.get(token)?.stage !== "code") return send(res, loginPage(nav(req), ENDED));
          sessions.promote(token);
          deps.trace({ variant: deps.variant, mode: deps.mode, kind: "session", detail: `sign-in code accepted for ${user.username}` });
          res.redirect(303, `${base}/${user.role === "admin" ? "admin" : "invoices"}`);
        },
        refuse(message, o = {}) {
          send(res, codePage(nav(req), { masked: shown, digits: m.digits, message, form: o.form ?? true }));
        },
      });
    } catch (err) {
      traceDbError(deps, err);
      if (!res.headersSent) send(res, loginPage(nav(req), FAILED));
    }
  });

  return router;
}
