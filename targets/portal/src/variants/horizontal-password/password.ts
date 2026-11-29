// The pages of the horizontal-password lesson: Account → Change password. The form carries the
// signed-in username in a hidden `customer` field ("so the same handler serves the back office"),
// the current password (where the mode asks for it) and the new one (`secret`). The routes and the
// page are the same in every mode; a mode chooses only whose password a request changes (`change`).
import type { Request, Router } from "express";
import { LOGIN_SQL, MESSAGES, createPortal, endCredentials } from "../../account.ts";
import type { SessionUser } from "../../session.ts";
import { traceDbError, traceSql } from "../../trace.ts";
import { FIELD_SECRET, FIELD_USER, QUIET, html, portal } from "../../views.ts";
import type { PortalNav } from "../../views.ts";
import type { PortalDeps } from "../index.ts";

/** The form's fields, as strings ("" when missing). */
export interface PasswordForm {
  /** The hidden field: the username the page was rendered for. */
  customer: string;
  current: string;
  secret: string;
}

/** Changes a password for the signed-in customer's request: the id of the customer it changed, or why not. */
export type Change = (deps: PortalDeps, form: PasswordForm, user: SessionUser) => Promise<{ ok: true; target: number } | { ok: false; message: string }>;

export const FIELD_CURRENT = "current";

export const PASSWORD_MESSAGES = {
  noCurrent: "Enter your current password.",
  wrongCurrent: "Your current password is wrong.",
  changed: "Your password has been changed.",
} as const;

const field = (req: Request, name: string): string => {
  const v = (req.body as Record<string, unknown> | undefined)?.[name];
  return typeof v === "string" ? v : "";
};

/** Runs one of a mode's queries, traced, with bound parameters. */
export async function run<T extends object = Record<string, unknown>>(deps: PortalDeps, sql: string, params: unknown[]): Promise<T[]> {
  traceSql(deps, sql, params);
  try {
    return (await deps.db.query<T & Record<string, unknown>>(sql, params)).rows;
  } catch (err) {
    traceDbError(deps, err);
    throw err;
  }
}

/** Whether `current` is the password of `username`: the sign-in's own query. */
export async function currentMatches(deps: PortalDeps, username: string, current: string): Promise<boolean> {
  return (await run(deps, LOGIN_SQL, [username, current])).length === 1;
}

/** Runs a mode's UPDATE (`… RETURNING id`) and returns the id of the customer it changed; no row is a failure. */
export async function setPassword(deps: PortalDeps, sql: string, params: unknown[]): Promise<{ ok: true; target: number } | { ok: false; message: string }> {
  const rows = await run<{ id: number }>(deps, sql, params);
  return rows[0] ? { ok: true, target: rows[0].id } : { ok: false, message: MESSAGES.failed };
}

/** An error to show above the form, or the change is done (`signedOut`: it was the customer's own session's password). */
type PageState = { message?: string; done?: { signedOut: boolean } };

const passwordPage = (nav: PortalNav, base: string, user: SessionUser, asksCurrent: boolean, state: PageState = {}): string =>
  portal(
    "Change password",
    nav,
    html`<h1>Change password</h1>
${
  state.done
    ? html`<p class="notice" role="status">${PASSWORD_MESSAGES.changed}</p>${
        state.done.signedOut ? html`<p><a class="button" href="${base}/login">Sign in again</a></p>` : html`<p><a class="button" href="${base}/invoices">Back to my invoices</a></p>`
      }`
    : html`${state.message ? html`<p class="alert" role="alert">${state.message}</p>` : html`<p class="muted">Signed in as ${user.username}. Choose a password you don't use anywhere else.</p>`}
<form method="post" action="${base}/account/password" class="row-form" autocomplete="off">
<input type="hidden" name="${FIELD_USER}" value="${user.username}">
${asksCurrent ? html`<label>Current password<input name="${FIELD_CURRENT}" type="text" class="masked" ${QUIET} required></label>` : ""}
<label>New password<input name="${FIELD_SECRET}" type="text" class="masked" ${QUIET} required></label>
<button type="submit">Change password</button>
</form>`
}`,
  );

/**
 * One mode's portal with the password page. `asksCurrent` shows the current-password field (the
 * vulnerable portal never asked for it). A successful change ends every session of the customer it
 * changed, as the password reset does.
 */
export function passwordRouter(deps: PortalDeps, change: Change, opts: { asksCurrent: boolean }): Router {
  const p = createPortal(deps, { links: [{ href: "/account/password", label: "Account" }] });

  p.router.get("/account/password", (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    p.send(res, passwordPage(p.nav(req), p.base, user, opts.asksCurrent));
  });

  p.router.post("/account/password", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const form: PasswordForm = { customer: field(req, FIELD_USER), current: field(req, FIELD_CURRENT), secret: field(req, FIELD_SECRET) };
    const again = (message: string, status: number) => p.send(res, passwordPage(p.nav(req), p.base, user, opts.asksCurrent, { message }), status);
    if (!form.secret) return again(MESSAGES.noSecret, 400);
    let result: Awaited<ReturnType<Change>>;
    try {
      result = await change(deps, form, user);
    } catch {
      return again(MESSAGES.failed, 500);
    }
    if (!result.ok) return again(result.message, 400);
    // A new password ends every session signed in with the old one (this request's, if it was its own),
    // and every remember-me token of the customer.
    try {
      await endCredentials(deps, p.sessions, result.target);
    } catch {
      return again(MESSAGES.failed, 500);
    }
    p.send(res, passwordPage(p.nav(req), p.base, user, opts.asksCurrent, { done: { signedOut: result.target === user.id } }));
  });

  return p.router;
}
