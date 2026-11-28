// The pages of the mass-assignment lesson: Account → Profile (`account/profile`), whose form saves the
// customer's name, email and city with `PATCH api/profile` (JSON, sent by `profile.js`). The routes,
// the page and the script are the same in every mode; a mode chooses only what a body may change
// (`save`). A session keeps the role it was signed in with, as every portal session does: a changed
// role takes effect at the customer's next sign-in.
import express from "express";
import type { NextFunction, Request, Response, Router } from "express";
import { createPortal } from "../../account.ts";
import type { SessionUser } from "../../session.ts";
import { tokenOf } from "../../session.ts";
import { FIELD_ADDRESS, QUIET, Safe, html, portal } from "../../views.ts";
import { run } from "../horizontal-password/password.ts";
import type { PortalDeps } from "../index.ts";

/** Saves a profile update for the signed-in customer: done, or the status and message to answer. */
export type Save = (deps: PortalDeps, user: SessionUser, body: Record<string, unknown>) => Promise<{ ok: true } | { status: number; error: string }>;

export const PROFILE_MESSAGES = {
  signIn: "Sign in first.",
  failed: "We couldn't save your profile.",
  saved: "Your profile has been saved.",
} as const;

const PROFILE_SQL = "SELECT full_name, email, city FROM customers WHERE id = $1";

interface ProfileRow {
  full_name: string;
  email: string;
  city: string;
}

/**
 * The profile form's script, the same in every mode: it sends the three fields as JSON and shows the
 * answer with textContent. The API's path is relative to the script's own address (the mode's base).
 */
export const PROFILE_JS = `// Nordvik customer portal: the profile form.
(() => {
  const root = document.currentScript ? document.currentScript.src : location.href;
  const form = document.querySelector("form[data-profile]");
  const status = document.querySelector("[data-profile-status]");
  if (!form || !status) return;
  const value = (name) => String(new FormData(form).get(name) ?? "");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("button[type=submit]");
    if (button) button.disabled = true;
    try {
      const res = await fetch(new URL("api/profile", root), {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ full_name: value("full_name"), email: value("${FIELD_ADDRESS}"), city: value("city") }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "HTTP " + res.status);
      status.textContent = ${JSON.stringify(PROFILE_MESSAGES.saved)};
    } catch (err) {
      status.textContent = err instanceof Error ? err.message : ${JSON.stringify(PROFILE_MESSAGES.failed)};
    } finally {
      if (button) button.disabled = false;
    }
  });
})();
`;

/** The script's tag: a constant, so no value is ever interpolated next to it. The page is one level down (`account/`). */
const SCRIPT_TAG = new Safe('<script src="../profile.js" defer></script>');

const profilePage = (title: string, nav: Parameters<typeof portal>[1], p: ProfileRow, username: string): string =>
  portal(
    title,
    nav,
    html`<h1>Profile</h1>
<p class="muted" role="status" data-profile-status>Signed in as ${username}. Your name, email and city appear on your invoices.</p>
<form class="row-form" autocomplete="off" data-profile>
<label>Name<input name="full_name" value="${p.full_name}" ${QUIET} required maxlength="96"></label>
<label>Email<input name="${FIELD_ADDRESS}" value="${p.email}" ${QUIET} required maxlength="128"></label>
<label>City<input name="city" value="${p.city}" ${QUIET} required maxlength="64"></label>
<button type="submit">Save</button>
</form>
${SCRIPT_TAG}`,
  );

const answer = (res: Response, status: number, body: object) => {
  res.status(status).setHeader("cache-control", "no-store").json(body);
};

/** express.json, with a body it can't parse answered as the API's own 400 (not Express's error page). */
const json = express.json({ limit: "4kb" });
const parseJson = (req: Request, res: Response, next: NextFunction) => {
  json(req, res, (err?: unknown) => (err ? answer(res, 400, { error: PROFILE_MESSAGES.failed }) : next()));
};

export function profileRouter(deps: PortalDeps, save: Save): Router {
  const p = createPortal(deps, { links: [{ href: "/account/profile", label: "Account" }] });

  p.router.get("/account/profile", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const nav = { ...p.nav(req), user: { username: user.username, role: user.role } };
    let row: ProfileRow | undefined;
    try {
      [row] = await run<ProfileRow>(deps, PROFILE_SQL, [user.id]);
    } catch {
      row = undefined;
    }
    if (!row) {
      p.send(res, portal("Profile", nav, html`<h1>Profile</h1><p class="alert" role="alert">${PROFILE_MESSAGES.failed}</p>`), 500);
      return;
    }
    p.send(res, profilePage("Profile", nav, row, user.username));
  });

  p.router.get("/profile.js", (_req, res) => {
    res.type("text/javascript").setHeader("cache-control", "no-store").send(PROFILE_JS);
  });

  p.router.patch("/api/profile", parseJson, async (req, res) => {
    const user = p.sessions.get(tokenOf(req));
    if (!user) return answer(res, 401, { error: PROFILE_MESSAGES.signIn });
    const body: unknown = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) return answer(res, 400, { error: PROFILE_MESSAGES.failed });
    const fields = body as Record<string, unknown>;
    const sent = `profile: PATCH ${req.url}: ${user.username} sent ${Object.keys(fields).join(", ") || "nothing"}`;
    const result = await save(deps, user, fields);
    if ("error" in result) {
      deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `${sent} → refused: ${result.error}` });
      return answer(res, result.status, { error: result.error });
    }
    deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail: `${sent} → saved` });
    answer(res, 200, { ok: true });
  });

  return p.router;
}
