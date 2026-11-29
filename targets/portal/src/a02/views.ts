// The A02 pages: the Try it console, preferences, share links, the app and the help page. Every
// interpolated value goes through the auto-escaping `html` tag; the scripts are files under /static/a02/,
// never inline.
import { FIELD_SECRET, FIELD_USER, Safe, day, html, page, portal, QUIET, sekOrText } from "../views.ts";
import type { PortalNav } from "../views.ts";

// ---- Try it: the API console (R16) ---------------------------------------------------------------------

/** `api` is the mode's API root (`<base>/api/v2/`), `token` the pre-filled token (may be empty), `session` whether "Get my token" starts a cookie session. */
export const tryItView = (nav: PortalNav, o: { api: string; token: string; session: boolean }): string =>
  portal(
    "Try it",
    nav,
    html`<div class="try">
<h1>Try the API</h1>
<p id="api-status" class="muted" role="status"></p>
<label class="try-token">Token<textarea id="token" name="token" rows="2" ${QUIET}>${o.token}</textarea></label>
<div class="try-out"><pre id="jwt-header" aria-label="Token header"></pre><pre id="jwt-claims" aria-label="Token claims"></pre></div>
<form id="token-form" class="row-form" autocomplete="off">
<label>Customer name<input id="try-user" name="${FIELD_USER}" ${QUIET}></label>
<label>Password<input id="try-secret" name="${FIELD_SECRET}" type="text" class="masked" ${QUIET}></label>
<button type="submit">Get my token</button>
</form>
<p class="actions"><button type="button" id="get-invoices">Get invoices</button><button type="button" id="get-customers" class="secondary">Get customers (admins)</button></p>
<div id="result"></div>
</div>
<script src="/static/a02/try-it.js" defer></script>`,
    { data: { api: o.api, token: o.token, "sign-in": o.session ? "session" : "token" } },
  );

// ---- preferences -----------------------------------------------------------------------------------------

export const prefsView = (nav: PortalNav, o: { name: string; lang: string; saved: boolean }): string =>
  portal(
    "Preferences",
    nav,
    html`<h1>Hello, ${o.name}</h1>
${o.saved ? html`<p class="notice" role="status">Your preferences are saved.</p>` : html`<p class="muted">How the portal greets you.</p>`}
<form method="post" action="${nav.base}/preferences" class="stack-form" autocomplete="off">
<label>Display name<input name="name" value="${o.name}" maxlength="40" ${QUIET}></label>
<label>Language<select name="lang" autocomplete="off"><option value="sv"${o.lang === "sv" ? html` selected` : ""}>Svenska</option><option value="en"${o.lang === "en" ? html` selected` : ""}>English</option></select></label>
<p class="actions"><button type="submit">Save</button></p>
</form>`,
  );

// ---- share links ---------------------------------------------------------------------------------------------

/** The Share button in an invoice's row on "My invoices" (the victim bot finds it by its role and name). */
export const shareButton = (nav: PortalNav, number: unknown): Safe =>
  html`<form method="post" action="${nav.base}/invoices/${String(number ?? "")}/share" class="inline" autocomplete="off"><button type="submit" class="small secondary" aria-label="Share with your accountant">Share</button></form>`;

/** "Share link: <origin><base>/share/<token>": the token alone is in `[data-share-link]`. */
export const shareLinkView = (nav: PortalNav, o: { number: string; origin: string; token: string }): string =>
  portal(
    "Share link",
    nav,
    html`<h1>Share ${o.number}</h1>
<p class="notice" role="status">Anyone with the link can see this invoice. Send it to your accountant.</p>
<p class="share-link">Share link: <a href="${nav.base}/share/${o.token}">${o.origin}${nav.base}/share/<span data-share-link>${o.token}</span></a></p>
<p class="actions"><a class="button" href="${nav.base}/invoices">Back to my invoices</a></p>`,
  );

export interface SharedInvoice {
  number: unknown;
  description: unknown;
  amount_sek: unknown;
  status: unknown;
  issued: unknown;
  full_name: unknown;
}

export const sharedInvoiceView = (nav: PortalNav, i: SharedInvoice): string =>
  portal(
    "Shared invoice",
    nav,
    html`<h1>Shared invoice ${String(i.number ?? "")} · ${String(i.full_name ?? "")}</h1>
<dl class="facts">
<div><dt>Issued</dt><dd>${day(i.issued)}</dd></div>
<div><dt>Item</dt><dd title="${String(i.description ?? "")}">${String(i.description ?? "")}</dd></div>
<div><dt>Status</dt><dd>${String(i.status ?? "")}</dd></div>
<div><dt>Amount</dt><dd class="amount">${sekOrText(i.amount_sek)}</dd></div>
</dl>`,
  );

export const invalidLinkView = (nav: PortalNav): string =>
  portal("Link not valid", nav, html`<h1>Link not valid</h1>
<p class="muted">This link is not valid or has expired.</p>`);

export const shareBusyView = (nav: PortalNav): string =>
  portal("Try again", nav, html`<h1>Try again</h1>
<p class="alert" role="alert">We could not make a link just now. Please try again.</p>
<p class="actions"><a class="button" href="${nav.base}/invoices">Back to my invoices</a></p>`);

// ---- the app (R11) and its help page --------------------------------------------------------------------------

export type TokenStore = "local" | "session" | "cookie";

/** `<variant>/<mode>` from the mode base: the key of the app's stored token is per mode (R13). */
const scopeOf = (base: string): string => base.replace(/^\/v\//, "");

function appShell(title: string, base: string, body: Safe, data: Record<string, string>, script: string): string {
  const attrs = Object.entries(data).map(([k, v]) => html` data-${k}="${v}"`);
  return page(
    title,
    html`<header class="bar">
<a class="brand" href="${base}/app">Nordvik</a><span class="tagline">Customer app</span>
<nav aria-label="App"><a href="${base}/app">Invoices</a><a href="${base}/help">Help</a></nav>
</header>
<main${attrs}>${body}</main>
<script src="/static/a02/${script}" defer></script>`,
  );
}

export const appLoginView = (base: string, store: TokenStore): string =>
  appShell(
    "Sign in",
    base,
    html`<h1>Sign in to the Nordvik app</h1>
<p id="login-error" class="alert" role="alert" hidden></p>
<form id="app-login" method="post" action="${base}/app/login" class="stack-form" autocomplete="off">
<label>Customer name<input id="login-user" name="${FIELD_USER}" ${QUIET} required></label>
<label>Password<input id="login-secret" name="${FIELD_SECRET}" type="text" class="masked" ${QUIET} required></label>
<p class="actions"><button type="submit">Sign in</button></p>
</form>`,
    { "token-store": store, scope: scopeOf(base), api: `${base}/api/v2/`, next: `${base}/app` },
    "app.js",
  );

export const appHomeView = (base: string, store: TokenStore): string =>
  appShell(
    "Invoices",
    base,
    html`<div class="head-row"><h1>Your invoices</h1><button type="button" id="sign-out" class="secondary">Sign out</button></div>
<p id="app-status" class="muted small" role="status"></p>
<div id="invoices"></div>`,
    { "token-store": store, scope: scopeOf(base), api: `${base}/api/v2/`, login: `${base}/app/login` },
    "app.js",
  );

export const helpView = (base: string): string =>
  appShell(
    "Help",
    base,
    html`<h1>Help</h1>
<form id="help-form" class="row-form" autocomplete="off">
<label>Search the help<input id="help-q" name="q" ${QUIET}></label>
<button type="submit">Search</button>
</form>
<p id="results" class="muted" role="status"></p>
<p class="muted small">Popular: invoices, sharing an invoice, changing your password.</p>`,
    {},
    "help.js",
  );
