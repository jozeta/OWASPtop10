// The pages of the csrf-get lesson: Account → "Send my invoices to". The setting began as the link in a
// confirmation email, `account/einvoice?email=…`, so in the vulnerable and naive modes that GET is the
// change itself (`change: "get"`), behind the mode's `guard`. The fixed mode (`change: "post"`) keeps
// the link, but it only shows a confirm page; the change is a POST with the session's CSRF token from
// the portal's own Origin. Every request to the link writes the Referer it came with as a trace note.
import type { Request, Router } from "express";
import { createPortal } from "../../account.ts";
import type { Portal } from "../../account.ts";
import type { SessionUser } from "../../session.ts";
import { accountPage, checkOrigin, loadSettings, sameToken } from "../../settings.ts";
import { QUIET, html, portal } from "../../views.ts";
import type { Safe } from "../../views.ts";
import { run } from "../horizontal-password/password.ts";
import type { PortalDeps } from "../index.ts";

export interface EinvoiceOptions {
  /** "get": the link changes the address. "post": the link asks, and a POST with the token changes it. */
  change: "get" | "post";
  /** For `change: "get"`: a reason to refuse the request (a 403 page), or undefined to go ahead. */
  guard?: (req: Request, deps: PortalDeps) => string | undefined;
}

export const EINVOICE_MESSAGES = {
  badEmail: "Enter an email address (at most 128 characters).",
  expired: "This form has expired. Open Account and try again.",
  foreign: "This request came from another site.",
  failed: "Something went wrong. Please try again.",
} as const;

const UPDATE_SQL = "UPDATE customer_settings SET einvoice_email = $1 WHERE customer_id = $2";
/** One address: no spaces, one @, a dot in the domain; the column holds 128 characters. */
const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]+$/;
const FIELD_EMAIL = "email";
const FIELD_CSRF = "csrf";

const validEmail = (v: unknown): v is string => typeof v === "string" && v.length <= 128 && EMAIL.test(v);
const bodyField = (req: Request, name: string): string => {
  const v = (req.body as Record<string, unknown> | undefined)?.[name];
  return typeof v === "string" ? v : "";
};

/** The e-invoice form on the Account page: a GET to the link, or a POST with the session's token. */
const einvoiceForm = (base: string, user: SessionUser, current: string, change: EinvoiceOptions["change"]): Safe =>
  html`<form method="${change}" action="${base}/account/einvoice" class="row-form" autocomplete="off">
${change === "post" ? html`<input type="hidden" name="${FIELD_CSRF}" value="${user.csrf}">` : ""}<label>Send my invoices to<input name="${FIELD_EMAIL}" value="${current}" ${QUIET} required maxlength="128"></label>
<button type="submit">Save</button>
</form>`;

/** The fixed mode's answer to the link: a question, not a change. */
const confirmPage = (p: Portal, req: Request, user: SessionUser, email: string): string =>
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
  );

/** One mode's portal with the Account page and its e-invoice setting. */
export function einvoiceRouter(deps: PortalDeps, opts: EinvoiceOptions): Router {
  const p = createPortal(deps, { links: [{ href: "/account", label: "Account" }] });
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });

  const account = async (req: Request, user: SessionUser, message?: string, status = 200): Promise<string> => {
    const s = await loadSettings(deps, user.id);
    return accountPage(p.nav(req), s, { einvoice: einvoiceForm(p.base, user, s.einvoiceEmail, opts.change), ...(message ? { message, status } : {}) });
  };

  const save = async (user: SessionUser, email: string): Promise<boolean> => {
    try {
      await run(deps, UPDATE_SQL, [email, user.id]);
      return true;
    } catch {
      return false;
    }
  };

  p.router.get("/account", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    p.send(res, await account(req, user));
  });

  p.router.get("/account/einvoice", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const referer = req.get("referer") ?? "none";
    const refusal = opts.change === "get" ? opts.guard?.(req, deps) : undefined;
    note(opts.guard && opts.change === "get" ? `referer: ${referer} → ${refusal ? "refused" : "allowed"}` : `referer: ${referer}`);
    if (refusal) return p.send(res, await account(req, user, refusal, 403), 403);
    const email = req.query[FIELD_EMAIL];
    if (!validEmail(email)) return p.send(res, await account(req, user, EINVOICE_MESSAGES.badEmail, 400), 400);
    if (opts.change === "post") return p.send(res, confirmPage(p, req, user, email));
    if (!(await save(user, email))) return p.send(res, await account(req, user, EINVOICE_MESSAGES.failed, 500), 500);
    res.redirect(303, `${p.base}/account`);
  });

  if (opts.change === "post") {
    p.router.post("/account/einvoice", async (req, res) => {
      const user = p.signedIn(req, res);
      if (!user) return;
      if (!checkOrigin(req, deps)) return p.send(res, await account(req, user, EINVOICE_MESSAGES.foreign, 403), 403);
      if (!sameToken(bodyField(req, FIELD_CSRF), user.csrf)) return p.send(res, await account(req, user, EINVOICE_MESSAGES.expired, 403), 403);
      const email = bodyField(req, FIELD_EMAIL);
      if (!validEmail(email)) return p.send(res, await account(req, user, EINVOICE_MESSAGES.badEmail, 400), 400);
      if (!(await save(user, email))) return p.send(res, await account(req, user, EINVOICE_MESSAGES.failed, 500), 500);
      res.redirect(303, `${p.base}/account`);
    });
  }

  return p.router;
}
