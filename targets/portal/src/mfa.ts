// The sign-in code step the two MFA variants share: issuing a code (stored, and mailed to the
// customer's stored address), finding the live one, and the page that asks for it. Ordinary, safe
// code: what a mode gets wrong (how many digits, how many guesses, which code it accepts) lives in its
// mode files.
import type { PortalUser } from "./account.ts";
import { scopeOf } from "./account.ts";
import { sendMail } from "./mailer.ts";
import { traceSql } from "./trace.ts";
import type { PortalDeps } from "./variants/index.ts";
import { FIELD_CODE, QUIET, html, portal } from "./views.ts";
import type { PortalNav } from "./views.ts";

/** A sign-in code lives 10 minutes. */
export const MFA_MINUTES = 10;

/** The address as the code page shows it: the first letter, then the domain ("e•••@nordvik.example"). */
export const maskEmail = (email: string): string => {
  const at = email.lastIndexOf("@");
  return at < 1 ? "•••" : `${email[0]}•••${email.slice(at)}`;
};

const ISSUE_SQL = "INSERT INTO mfa_codes (scope, customer_id, code) VALUES ($1, $2, $3)";
const LIVE_SQL = `SELECT id, code, attempts FROM mfa_codes
 WHERE scope = $1 AND customer_id = $2 AND used_at IS NULL AND created_at > now() - interval '${MFA_MINUTES} minutes'
 ORDER BY id DESC LIMIT 1`;

/** Stores a new sign-in code for this mode and mails it to the customer's stored address. */
export async function issueCode(deps: PortalDeps, user: PortalUser, code: string): Promise<void> {
  // The trace shows the code masked: the trace strip is on screen, and a live code there would be the
  // second factor handed out.
  traceSql(deps, ISSUE_SQL, [scopeOf(deps), user.id, "•••"]);
  await deps.db.query(ISSUE_SQL, [scopeOf(deps), user.id, code]);
  await mailCode(deps, user, code);
}

/** Mails a sign-in code to the customer's stored address (never one from a request). */
export async function mailCode(deps: PortalDeps, user: PortalUser, code: string): Promise<void> {
  await sendMail(deps, { to: user.email, subject: "Your Nordvik sign-in code", text: `Your sign-in code is ${code}. It is valid for ${MFA_MINUTES} minutes.` });
}

/** The customer's newest unused code of this mode that is still within its 10 minutes, if any. */
export async function liveCode(deps: PortalDeps, customerId: number): Promise<{ id: number; code: string; attempts: number } | undefined> {
  const params = [scopeOf(deps), customerId];
  traceSql(deps, LIVE_SQL, params);
  const { rows } = await deps.db.query<{ id: number; code: string; attempts: number }>(LIVE_SQL, params);
  return rows[0];
}

/**
 * The page that asks for the emailed code (posting to `login/code`). With `form` false it has no form,
 * only a link back to the sign-in.
 */
export function codePage(nav: PortalNav, p: { masked: string; digits: number; message?: string; form?: boolean }): string {
  const carry = nav.carry ? `?${nav.carry}` : "";
  return portal(
    "Sign-in code",
    nav,
    html`<h1>Check your email</h1>
${p.message ? html`<p class="alert" role="alert">${p.message}</p>` : ""}<p class="muted">Enter the ${p.digits}-digit code we emailed to ${p.masked}.</p>
${
  p.form === false
    ? html`<p class="actions"><a class="button" href="${nav.base}/login${carry}">Sign in again</a></p>`
    : html`<form method="post" action="${nav.base}/login/code${carry}" class="row-form" autocomplete="off">
<label>Code<input name="${FIELD_CODE}" type="text" class="masked" inputmode="numeric" maxlength="${p.digits}" ${QUIET} required></label>
<button type="submit">Continue</button>
</form>`
}`,
  );
}
