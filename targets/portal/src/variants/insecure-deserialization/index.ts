// The insecure-deserialization lesson's portal pages (A08, R5), the same code in every mode: the sign-in, the account
// page with its Preferences form, and the rest of the portal. A customer's theme and invoice language live in a cookie,
// `nordvik_prefs`: base64 of the JSON `{"theme":"light","lang":"sv"}` (F7), on the mode's path. Every page of the
// variant, the sign-in page included, reads it: the portal decodes the base64 and posts the text to Nordvik's
// preferences service (`PREFS_URL`, `POST /read/<mode>`), which answers the theme and language to show, or refuses the
// value, and then the portal sets the cookie back to the default. Without the cookie the portal sets the default and
// asks nothing. Ordinary, safe code: the lesson's flaw is how each mode of the preferences service reads the text
// (targets/prefs/src/variants/insecure-deserialization, the Fix diff), which runs in the service, never here.
import express from "express";
import type { NextFunction, Request, Response, Router } from "express";
import type { Mode } from "../../../../../packages/trace/src/types.ts";
import { createPortal, field } from "../../account.ts";
import { readCookie } from "../../a02/http.ts";
import { traceDbError } from "../../trace.ts";
import { html, portal } from "../../views.ts";
import type { PortalNav } from "../../views.ts";
import type { ModeFactory, PortalDeps } from "../index.ts";

export interface Prefs {
  theme: "light" | "contrast";
  lang: "sv" | "en";
}

export const PREFS_COOKIE = "nordvik_prefs";
const DEFAULT_PREFS: Prefs = { theme: "light", lang: "sv" };
/** The cookie's value: standard base64 of the JSON, as `base64 -d` reads it back. */
const encodePrefs = (p: Prefs): string => Buffer.from(JSON.stringify({ theme: p.theme, lang: p.lang }), "utf8").toString("base64");
export const DEFAULT_COOKIE = encodePrefs(DEFAULT_PREFS);
const THEMES: Readonly<Record<string, string>> = { light: "Standard", contrast: "High contrast" };
const LANGS: Readonly<Record<string, string>> = { sv: "Svenska", en: "English" };
/** Standard base64 of at most 4 KiB of text. */
const BASE64 = /^[A-Za-z0-9+/]{1,5464}={0,2}$/;

export const MESSAGES = {
  notRunning: "The preferences service is not running.",
  busy: "The preferences service is busy. Try again in a moment.",
  saved: "Preferences saved.",
  badChoice: "Choose a theme and a language from the lists.",
} as const;

/**
 * The preferences service's own bounds (targets/prefs/src/read.ts: 2 reads at once, 8 waiting, 3 s each): the last
 * queued read waits for the 10 ahead of it, two at a time, then runs. The portal waits that long and 5 s more.
 */
export const READ_TIMEOUT_MS = Math.ceil((2 + 8) / 2) * 3_000 + 3_000 + 5_000;

const PROFILE_SQL = "SELECT full_name, email FROM customers WHERE id = $1";

/** The preferences service, from the portal's environment: `http://10.68.0.21:4300` in the stack. */
const prefsUrl = (): string | undefined => process.env["PREFS_URL"];

const isPrefs = (v: unknown): v is Prefs => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return Object.keys(o).sort().join() === "lang,theme" && Object.hasOwn(THEMES, o["theme"] as string) && Object.hasOwn(LANGS, o["lang"] as string);
};

/** What a read came to: the service's prefs, its refusal, or no service (down) or no answer in time (busy). */
type Read = { kind: "prefs"; prefs: Prefs } | { kind: "refused" } | { kind: "down" } | { kind: "busy" };

const isTimeout = (err: unknown): boolean => err instanceof DOMException && (err.name === "TimeoutError" || err.name === "AbortError");

async function readPrefs(mode: Mode, text: string, ms: number): Promise<Read> {
  const base = prefsUrl();
  if (!base) return { kind: "down" };
  const signal = AbortSignal.timeout(ms);
  try {
    const res = await fetch(`${base}/read/${mode}`, { method: "POST", headers: { "content-type": "text/plain; charset=utf-8" }, body: text, signal, redirect: "error" });
    const body = await res.text();
    if (res.status === 503) return { kind: "busy" };
    if (res.status !== 200) return { kind: "down" };
    let answer: unknown;
    try {
      answer = JSON.parse(body);
    } catch {
      return { kind: "refused" };
    }
    const prefs = (answer as { prefs?: unknown } | null)?.prefs;
    return isPrefs(prefs) ? { kind: "prefs", prefs: { theme: prefs.theme, lang: prefs.lang } } : { kind: "refused" };
  } catch (err) {
    return isTimeout(err) || signal.aborted ? { kind: "busy" } : { kind: "down" };
  }
}

function accountPage(nav: PortalNav, profile: { full_name: string; email: string }, prefs: Prefs, saved: boolean, message?: string): string {
  const options = (all: Readonly<Record<string, string>>, chosen: string) =>
    Object.entries(all).map(([value, label]) => (value === chosen ? html`<option value="${value}" selected>${label}</option>` : html`<option value="${value}">${label}</option>`));
  return portal(
    "Account",
    nav,
    html`<div class="head-row"><h1>Your account</h1>
<form method="post" action="${nav.base}/logout"><button type="submit" class="secondary">Sign out</button></form></div>
<p class="muted">${profile.full_name} · ${profile.email}</p>
${message ? html`<p class="alert" role="alert">${message}</p>` : saved ? html`<p class="notice" role="status">${MESSAGES.saved}</p>` : ""}
<h2 class="section">Preferences</h2>
<form method="post" action="${nav.base}/account/preferences" class="row-form" autocomplete="off">
<label>Theme<select name="theme">${options(THEMES, prefs.theme)}</select></label>
<label>Invoice language<select name="lang">${options(LANGS, prefs.lang)}</select></label>
<button type="submit">Save</button>
</form>
<p class="muted small">Kept in this browser. Your invoices and reminders are written in ${LANGS[prefs.lang]}.</p>`,
  );
}

export function prefsRouter(deps: PortalDeps, options: { readMs?: number } = {}): Router {
  const readMs = options.readMs ?? READ_TIMEOUT_MS;
  const base = `/v/${deps.variant}/${deps.mode}`;
  const note = (detail: string) => deps.trace({ variant: deps.variant, mode: deps.mode, kind: "note", detail });
  const seen = new WeakMap<Request, Prefs>();
  const prefsOf = (req: Request): Prefs => seen.get(req) ?? DEFAULT_PREFS;
  const p = createPortal(deps, {
    links: [{ href: "/account", label: "Account" }],
    loginNext: (_req, _next, landing) => (landing === "admin" ? landing : "account"),
    theme: (req) => prefsOf(req).theme,
  });
  const writeCookie = (res: Response, prefs: Prefs) => {
    // Unencoded: base64's `+`, `/` and `=` are valid in a cookie, and the value stays exactly what `base64 -d` reads.
    res.cookie(PREFS_COOKIE, encodePrefs(prefs), { path: `${base}/`, httpOnly: true, sameSite: "lax", encode: String });
  };
  const unavailable = (req: Request, res: Response, message: string) => {
    p.send(res, portal("Preferences", p.nav(req), html`<h1>Your preferences could not be read</h1><p class="alert" role="alert">${message}</p>`), 503);
  };

  const router = express.Router();
  // Every page of the variant: the cookie read first.
  router.use(async (req: Request, res: Response, next: NextFunction) => {
    const raw = readCookie(req, PREFS_COOKIE);
    if (raw === undefined) {
      writeCookie(res, DEFAULT_PREFS);
      return next();
    }
    let value = raw;
    try {
      value = decodeURIComponent(raw);
    } catch {
      // Not percent-encoded: the value as it is.
    }
    if (!BASE64.test(value)) {
      note("prefs: refused the cookie (not base64); reset to light, Svenska");
      writeCookie(res, DEFAULT_PREFS);
      return next();
    }
    const read = await readPrefs(deps.mode, Buffer.from(value, "base64").toString("utf8"), readMs);
    if (read.kind === "down") {
      note("prefs: the preferences service is not running");
      return unavailable(req, res, MESSAGES.notRunning);
    }
    if (read.kind === "busy") {
      note("prefs: the preferences service is busy");
      return unavailable(req, res, MESSAGES.busy);
    }
    if (read.kind === "refused") {
      note("prefs: refused the cookie; reset to light, Svenska");
      writeCookie(res, DEFAULT_PREFS);
      return next();
    }
    seen.set(req, read.prefs);
    note(`prefs: read the cookie: theme ${read.prefs.theme}, ${LANGS[read.prefs.lang]}`);
    next();
  });

  const profileOf = async (id: number) => {
    const { rows } = await deps.db.query<{ full_name: string; email: string }>(PROFILE_SQL, [id]);
    return rows[0];
  };

  router.get("/account", async (req, res, next) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    try {
      const profile = (await profileOf(user.id)) ?? { full_name: user.username, email: "" };
      p.send(res, accountPage(p.nav(req), profile, prefsOf(req), req.query["saved"] === "1"));
    } catch (err) {
      traceDbError(deps, err);
      next(err);
    }
  });

  router.post("/account/preferences", async (req, res, next) => {
    const user = p.signedIn(req, res);
    if (!user) return;
    const theme = field(req, "theme");
    const lang = field(req, "lang");
    if (!Object.hasOwn(THEMES, theme) || !Object.hasOwn(LANGS, lang)) {
      try {
        const profile = (await profileOf(user.id)) ?? { full_name: user.username, email: "" };
        p.send(res, accountPage(p.nav(req), profile, prefsOf(req), false, MESSAGES.badChoice), 400);
      } catch (err) {
        traceDbError(deps, err);
        next(err);
      }
      return;
    }
    writeCookie(res, { theme, lang } as Prefs);
    note(`prefs: ${user.username} saved theme ${theme}, ${LANGS[lang]}`);
    res.redirect(303, `${base}/account?saved=1`);
  });

  router.use(p.router);
  return router;
}

const factory: ModeFactory = (deps) => prefsRouter(deps);
export const DESERIALIZATION_VARIANTS: Record<string, Partial<Record<Mode, ModeFactory>>> = {
  "insecure-deserialization": { vulnerable: factory, naive: factory, fixed: factory },
};

