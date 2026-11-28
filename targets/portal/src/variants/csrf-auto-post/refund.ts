// The pages of the csrf-auto-post lesson: Account → "Refunds go to". The setting is a POST
// (`account/refund`), the same route in every mode. What a mode decides is how it reads the request:
// the body parsers that run first (`parsers`) and how the IBAN is taken from it, with any checks
// (`read`). Those two are in the mode files. A form request is answered with a 303 to Account (or the
// Account page with the error), a JSON request with `{ok:true}` (or `{error}`). In the naive and fixed
// modes the form is sent by `refund.js` with fetch, as JSON; in fixed it adds the session's token,
// which the page carries on `<main data-csrf>` (`token`).
import type { NextFunction, Request, RequestHandler, Response, Router } from "express";
import { createPortal } from "../../account.ts";
import type { SessionUser } from "../../session.ts";
import { tokenOf } from "../../session.ts";
import { IBAN, accountPage, loadSettings } from "../../settings.ts";
import { QUIET, Safe, html } from "../../views.ts";
import { run } from "../horizontal-password/password.ts";
import type { PortalDeps } from "../index.ts";

/** Takes the IBAN from a signed-in customer's request, or says why not (the status and the message). */
export type ReadIban = (req: Request, deps: PortalDeps, user: SessionUser) => { iban: string } | { status: number; error: string };

export interface RefundOptions {
  /** Body parsers for `POST account/refund`, after the portal's global urlencoded one. */
  parsers: RequestHandler[];
  read: ReadIban;
  /** A script the Account page loads to send the form (`refund.js`), as a path under the mode's base. */
  script?: string;
  /** Put the session's CSRF token on `<main data-csrf>`, for the script to send as `X-CSRF-Token`. */
  token?: boolean;
}

export const REFUND_MESSAGES = {
  badIban: "Enter a Swedish IBAN: SE and 22 digits.",
  sendJson: "Send JSON.",
  expired: "This form has expired. Open Account and try again.",
  foreign: "This request came from another site.",
  signIn: "Sign in first.",
  failed: "Something went wrong. Please try again.",
} as const;

const UPDATE_SQL = "UPDATE customer_settings SET refund_iban = $1 WHERE customer_id = $2";
const FIELD_IBAN = "iban";

/** The `iban` of a parsed body, or "" when there is none (validation then refuses it). */
export const ibanOf = (body: unknown): string => {
  const v = body && typeof body === "object" ? (body as Record<string, unknown>)[FIELD_IBAN] : undefined;
  return typeof v === "string" ? v : "";
};

/**
 * The refund form's script: it sends the IBAN as JSON (with `X-CSRF-Token` when the page carries one)
 * and reloads Account, or shows the error with textContent. It posts to the form's own action.
 */
export const REFUND_JS = `// Nordvik customer portal: the refund account form.
(() => {
  const form = document.querySelector("form[data-refund]");
  const status = document.querySelector("[data-refund-status]");
  const main = document.querySelector("main");
  if (!form || !status) return;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("button[type=submit]");
    if (button) button.disabled = true;
    const headers = { "content-type": "application/json", accept: "application/json" };
    const token = main ? main.dataset.csrf : undefined;
    if (token) headers["x-csrf-token"] = token;
    try {
      const res = await fetch(form.action, {
        method: "POST",
        credentials: "same-origin",
        headers,
        body: JSON.stringify({ ${FIELD_IBAN}: String(new FormData(form).get("${FIELD_IBAN}") ?? "") }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "HTTP " + res.status);
      location.reload();
    } catch (err) {
      status.textContent = err instanceof Error ? err.message : ${JSON.stringify(REFUND_MESSAGES.failed)};
      status.hidden = false;
      if (button) button.disabled = false;
    }
  });
})();
`;

/** The refund form on the Account page; with a script, the script sends it (and shows errors in the status line). */
const refundForm = (base: string, current: string, script: string | undefined): Safe =>
  html`<form method="post" action="${base}/account/refund" class="row-form" autocomplete="off"${script ? new Safe(" data-refund") : ""}>
<label>Refund to<input name="${FIELD_IBAN}" value="${current}" ${QUIET} required maxlength="34"></label>
<button type="submit">Save</button>
</form>${script ? html`
<p class="alert" role="alert" data-refund-status hidden></p>
<script src="${base}/${script}" defer></script>` : ""}`;

/** A request the portal's own script sent (JSON), as opposed to a form. */
const wantsJson = (req: Request): boolean => Boolean(req.is("application/json"));

/** One mode's portal with the Account page and its refund setting. */
export function refundRouter(deps: PortalDeps, opts: RefundOptions): Router {
  const p = createPortal(deps, { links: [{ href: "/account", label: "Account" }] });

  /** The Account page; a refusal's copy (`message`) never carries the session's token. */
  const account = async (req: Request, user: SessionUser, message?: string, status = 200): Promise<string> => {
    const s = await loadSettings(deps, user.id);
    return accountPage(p.nav(req), s, {
      refund: refundForm(p.base, s.refundIban, opts.script),
      ...(message ? { message, status } : {}),
      ...(opts.token && !message ? { csrf: user.csrf } : {}),
    });
  };

  /** An error, as the request's own kind of answer: JSON for the script, the Account page for a form. */
  const refuse = async (req: Request, res: Response, user: SessionUser | undefined, status: number, error: string): Promise<void> => {
    if (wantsJson(req) || !user) {
      res.status(status).setHeader("cache-control", "no-store").json({ error });
      return;
    }
    p.send(res, await account(req, user, error, status), status);
  };

  /**
   * A parser's error (too large, broken JSON) is answered as a 400, not with Express's error page. The
   * answer may need the database (the Account page); if that fails, Express's 500 answers instead.
   */
  const parsers = opts.parsers.map(
    (parse): RequestHandler =>
      (req: Request, res: Response, next: NextFunction) => {
        parse(req, res, (err?: unknown) => {
          if (!err) return next();
          const user = p.sessions.get(tokenOf(req));
          refuse(req, res, user, 400, REFUND_MESSAGES.sendJson).catch(next);
        });
      },
  );

  p.router.get("/account", async (req, res) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    p.send(res, await account(req, user));
  });

  if (opts.script) {
    p.router.get(`/${opts.script}`, (_req, res) => {
      res.type("text/javascript").setHeader("cache-control", "no-store").send(REFUND_JS);
    });
  }

  p.router.post("/account/refund", ...parsers, async (req, res) => {
    if (wantsJson(req) && !p.sessions.get(tokenOf(req))) return refuse(req, res, undefined, 401, REFUND_MESSAGES.signIn);
    const user = p.signedIn(req, res);
    if (!user) return;
    const read = opts.read(req, deps, user);
    if ("error" in read) return refuse(req, res, user, read.status, read.error);
    if (!IBAN.test(read.iban)) return refuse(req, res, user, 400, REFUND_MESSAGES.badIban);
    try {
      await run(deps, UPDATE_SQL, [read.iban, user.id]);
    } catch {
      return refuse(req, res, user, 500, REFUND_MESSAGES.failed);
    }
    if (wantsJson(req)) {
      res.status(200).setHeader("cache-control", "no-store").json({ ok: true });
      return;
    }
    res.redirect(303, `${p.base}/account`);
  });

  return p.router;
}
