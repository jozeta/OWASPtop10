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

/** At most CODE_CAP codes per customer and mode in CAP_MINUTES, for a mode that caps them. */
const CODE_CAP = 3;
const CAP_MINUTES = 15;
/** The sign-in's answer once a customer's codes are used up. */
export const CAPPED = `Too many sign-in attempts. Try again in ${CAP_MINUTES} minutes.`;
// One customer's sign-ins wait for each other (a transaction-level lock on scope and customer), so
// the count and the INSERT can't be raced.
const LOCK_SQL = "SELECT pg_advisory_xact_lock(hashtext($1), $2)";
const CAPPED_ISSUE_SQL = `INSERT INTO mfa_codes (scope, customer_id, code)
SELECT $1::varchar, $2::int, $3::varchar
 WHERE (SELECT count(*) FROM mfa_codes WHERE scope = $1::varchar AND customer_id = $2::int AND created_at > now() - interval '${CAP_MINUTES} minutes') < ${CODE_CAP}
RETURNING id`;

/**
 * Stores a new sign-in code unless the customer already has CODE_CAP in this mode's last 15 minutes
 * (counted under a lock); true when it stored one. It mails nothing: the caller mails the code.
 */
export async function issueCappedCode(deps: PortalDeps, user: PortalUser, code: string): Promise<boolean> {
  const client = await deps.db.connect();
  let broken: Error | undefined;
  try {
    await client.query("BEGIN");
    await client.query(LOCK_SQL, [scopeOf(deps), user.id]);
    traceSql(deps, CAPPED_ISSUE_SQL, [scopeOf(deps), user.id, "••••••"]);
    const issued = ((await client.query(CAPPED_ISSUE_SQL, [scopeOf(deps), user.id, code])).rowCount ?? 0) === 1;
    await client.query("COMMIT");
    return issued;
  } catch (err) {
    broken = err instanceof Error ? err : new Error(String(err));
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    // A client whose statement failed is destroyed by the pool, never handed to the next request.
    client.release(broken);
  }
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
