// The pages of the csrf-get lesson: Account → "Send my invoices to". The setting began as the link in a
// confirmation email, `account/einvoice?email=…`. This file is the plumbing every mode shares: the
// Account page with the e-invoice form, the fixed mode's confirm page, the address check, the UPDATE
// and the Referer note. The routes that decide the lesson, `GET account/einvoice` (and in fixed
// `POST account/einvoice`), are registered by the mode files, so the diff shows them.
import type { Request, Response, Router } from "express";
import { createPortal } from "../../account.ts";
import type { SessionUser } from "../../session.ts";
import { accountPage, loadSettings } from "../../settings.ts";
import { QUIET, html, portal } from "../../views.ts";
import type { Safe } from "../../views.ts";
import { run } from "../horizontal-password/password.ts";
import type { PortalDeps } from "../index.ts";

export const EINVOICE_MESSAGES = {
  badEmail: "Enter an email address (at most 128 characters).",
  expired: "This form has expired. Open Account and try again.",
  foreign: "This request did not come from the portal.",
  failed: "Something went wrong. Please try again.",
} as const;

export const FIELD_EMAIL = "email";
export const FIELD_CSRF = "csrf";

const UPDATE_SQL = "UPDATE customer_settings SET einvoice_email = $1 WHERE customer_id = $2";
/** One address: no spaces, one @, a dot in the domain; the column holds 128 characters. */
const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]+$/;

/** What a mode's routes get from the shared plumbing. Each helper that answers the request says so. */
export interface Einvoice {
  /** The current customer, or (having redirected to sign in) undefined. */
  signedIn(req: Request, res: Response): SessionUser | undefined;
  send(res: Response, body: string, status?: number): void;
  /** Writes the trace note `referer: <value|none>`, with ` → <decision>` when the mode made one. */
  refererNote(req: Request, decision?: "allowed" | "refused"): void;
  /** Answers with the Account page and `message` as its error, with `status`. */
  refuse(req: Request, res: Response, user: SessionUser, status: number, message: string): Promise<void>;
  /** The address when it is a valid one; otherwise answers the 400 Account page and returns undefined. */
  email(req: Request, res: Response, user: SessionUser, value: unknown): Promise<string | undefined>;
  /** A form field of a POST body, as a string ("" when missing). */
  field(req: Request, name: string): string;
  /** Saves the address for `user` (the traced UPDATE) and answers 303 → Account, or the error page. */
  save(req: Request, res: Response, user: SessionUser, email: string): Promise<void>;
  /** The fixed mode's answer to the link: a question with a POST form and the session's token. */
  confirmPage(req: Request, user: SessionUser, email: string): string;
}

/** A mode's routes, registered on its router: the lesson is in here. */
export type RegisterRoutes = (router: Router, e: Einvoice, deps: PortalDeps) => void;

/** The e-invoice form on the Account page: a GET to the link, or a POST with the session's token. */
const einvoiceForm = (base: string, user: SessionUser, current: string, method: "get" | "post"): Safe =>
  html`<form method="${method}" action="${base}/account/einvoice" class="row-form" autocomplete="off">
${method === "post" ? html`<input type="hidden" name="${FIELD_CSRF}" value="${user.csrf}">` : ""}<label>Send my invoices to<input name="${FIELD_EMAIL}" value="${current}" ${QUIET} required maxlength="128"></label>
<button type="submit">Save</button>
</form>`;

/**
 * One mode's portal with the Account page and its e-invoice setting. `form` is how the Account page's
 * own form sends the address (the link's GET, or a POST); `register` adds the mode's routes.
 */
export function einvoiceRouter(deps: PortalDeps, opts: { form: "get" | "post" }, register: RegisterRoutes): Router {
  const p = createPortal(deps, { links: [{ href: "/account", label: "Account" }] });

  /**
   * The Account page. A refusal's copy (`message`) has no POST form, so it never carries the session's
   * token: a refused request may have come from another site's frame.
   */
  const account = async (req: Request, user: SessionUser, message?: string, status = 200): Promise<string> => {
    const s = await loadSettings(deps, user.id);
    const form = message && opts.form === "post" ? undefined : einvoiceForm(p.base, user, s.einvoiceEmail, opts.form);
    return accountPage(p.nav(req), s, { ...(form ? { einvoice: form } : {}), ...(message ? { message, status } : {}) });
  };

  const e: Einvoice = {
    signedIn: p.signedIn,
    send: p.send,
    refererNote(req, decision) {
      const referer = req.get("referer") ?? "none";
      deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: decision ? `referer: ${referer} → ${decision}` : `referer: ${referer}` });
    },
    async refuse(req, res, user, status, message) {
      p.send(res, await account(req, user, message, status), status);
    },
    async email(req, res, user, value) {
      if (typeof value === "string" && value.length <= 128 && EMAIL.test(value)) return value;
      await e.refuse(req, res, user, 400, EINVOICE_MESSAGES.badEmail);
      return undefined;
    },
    field(req, name) {
      const v = (req.body as Record<string, unknown> | undefined)?.[name];
      return typeof v === "string" ? v : "";
    },
    async save(req, res, user, email) {
      try {
        await run(deps, UPDATE_SQL, [email, user.id]);
      } catch {
        return e.refuse(req, res, user, 500, EINVOICE_MESSAGES.failed);
      }
      res.redirect(303, `${p.base}/account`);
    },
    confirmPage: (req, user, email) =>
      portal(
        "Confirm e-invoice address",
        p.nav(req),
        html`<h1>Send your e-invoices to ${email}?</h1>
<p class="muted">Signed in as ${user.username}. Your invoices go to this address from now on.</p>
<form method="post" action="${p.base}/account/einvoice" class="row-form" autocomplete="off">
<input type="hidden" name="${FIELD_EMAIL}" value="${email}">
<input type="hidden" name="${FIELD_CSRF}" value="${user.csrf}">
<button type="submit">Confirm</button><a href="${p.base}/account">Cancel</a>
</form>`,
      ),
  };

  p.router.get("/account", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    p.send(res, await account(req, user));
  });

  register(p.router, e, deps);
  return p.router;
}
