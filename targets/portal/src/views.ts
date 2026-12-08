// Server-rendered views. Every interpolated value goes through the auto-escaping `html` tag: the
// portal's bugs are SQL injection, not cross-site scripting.
//
// The portal is shown in the presenter's Victim pane, a frame roughly 700 × 260–340 px, so every page
// is a compact web app that fits it without scrolling: short lists, one-row forms.

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

export class Safe {
  readonly value: string;
  constructor(value: string) {
    this.value = value;
  }
  toString(): string {
    return this.value;
  }
}

/** Tagged template: escapes interpolated values unless they are `Safe` markup or arrays of it. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): Safe {
  const part = (v: unknown): string => (v instanceof Safe ? v.value : Array.isArray(v) ? v.map(part).join("") : escapeHtml(String(v ?? "")));
  return new Safe(strings.reduce((out, s, i) => out + s + (i < values.length ? part(values[i]) : ""), ""));
}

/** The presenter's origin: Nordvik pages tell it their address (frame.js) so its address bar shows the real URL. */
export const presenterOrigin = process.env["PRESENTER_ORIGIN"] ?? "http://127.0.0.1:8080";

export const sek = (n: number) => `${new Intl.NumberFormat("en-GB").format(Math.round(n)).replace(/,/g, " ")} SEK`;
/** `sek(v)` for numbers, plain text for anything else (a UNION result puts any value in an amount cell). */
export const sekOrText = (v: unknown): string => (typeof v === "number" ? sek(v) : String(v ?? ""));
const pad = (n: number) => String(n).padStart(2, "0");
/** The calendar day: node-postgres reads DATE as local midnight, so use the local fields. Anything else as text. */
export const day = (d: unknown): string =>
  d instanceof Date ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : String(d ?? "");

/**
 * A whole Nordvik page (frame.js, the stylesheet) around `body`, with no header: the print view and the back office use
 * it. `theme` "contrast" is a customer's own choice (A08 insecure-deserialization's preferences): darker ink on the same
 * white page. Targets are light only, so there is no dark theme.
 */
export function page(title: string, body: Safe, theme?: "light" | "contrast"): string {
  return html`<!doctype html>
<html lang="en"${theme === "contrast" ? new Safe(' class="theme-contrast"') : ""} data-presenter-origin="${presenterOrigin}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title} · Nordvik</title>
<link rel="stylesheet" href="/static/nordvik.css">
<script src="/static/frame.js" defer></script>
</head>
<body>
${body}
</body>
</html>`.value;
}

/** Where the portal's links point: a lesson mode's own prefix, or the plain portal. */
export interface PortalNav {
  /** `/v/<variant>/<mode>` inside a lesson, `/app` for the plain portal. */
  base: string;
  /** The signed-in customer, if any. */
  user?: { username: string; role: string };
  /** Extra header links (a lesson's own pages), shown after Home. */
  links?: Array<{ href: string; label: string }>;
  /** A query parameter (`sid=<64 hex>`) for a session carried in the URL: every in-portal link and form gets it. */
  carry?: string;
  /** The service notice (A10): a banner above the page's content, shown as plain text. */
  notice?: string;
  /** Where the sign-in form posts, when a lesson sends it elsewhere than its own address (A02: the HTTPS origin). */
  loginAction?: string;
  /** The customer's chosen theme (A08 insecure-deserialization): standard when absent, or high contrast (still light). */
  theme?: "light" | "contrast";
}

/**
 * `href` with `carry` appended as a query parameter (before any `#fragment`). A link that may name
 * another origin never gets it: a scheme, or two leading slashes in any mix of `/` and `\` (browsers
 * read `\` as `/`), after any leading whitespace (which browsers drop). Without `carry` the href is unchanged.
 */
export function withCarry(href: string, carry: string | undefined): string {
  if (!carry || /^\s*(?:[a-z][a-z0-9+.-]*:|[\\/]{2})/i.test(href)) return href;
  // Browsers also drop tabs and line breaks anywhere in a URL (`/\t/evil.example` is `//evil.example`):
  // resolve the link as a browser does and carry the token only when it stays on this origin.
  const here = "http://portal.invalid";
  let resolved: URL;
  try {
    resolved = new URL(href.replace(/[\t\n\r]/g, ""), `${here}/`);
  } catch {
    return href;
  }
  if (resolved.origin !== here) return href;
  const hash = href.indexOf("#");
  const [path, fragment] = hash < 0 ? [href, ""] : [href.slice(0, hash), href.slice(hash)];
  return `${path}${path.includes("?") ? "&" : "?"}${carry}${fragment}`;
}

/**
 * Control characters and bidi controls, which text from outside (a cache, the fetch worker) never
 * shows as they are: `oneLine` turns each into a middle dot, `multiLine` keeps tabs and line breaks.
 */
// eslint-disable-next-line no-control-regex -- the point is to find control characters
const UNSAFE_ONE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
// eslint-disable-next-line no-control-regex -- the point is to find control characters
const UNSAFE_MULTI = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
export const oneLine = (s: string): string => s.replace(UNSAFE_ONE, "·");
export const multiLine = (s: string): string => s.replace(/\r\n/g, "\n").replace(UNSAFE_MULTI, "·");

/** `withCarry` for this nav: an in-portal href or form action. */
const at = (nav: PortalNav, href: string): string => withCarry(href, nav.carry);

/**
 * A page in the portal's layout: the header bar with the nav, and `body` as its main content.
 * `main.customer` puts the signed-in customer's id on `<main data-customer>`, `main.role` their role
 * on `<main data-role>`, and `main.csrf` the session's CSRF token on `<main data-csrf>`, for a page's own script.
 */
export function portal(title: string, nav: PortalNav, body: Safe, main: { customer?: number; role?: string; csrf?: string; data?: Record<string, string> } = {}): string {
  const account = nav.base
    ? nav.user
      ? html`<a href="${at(nav, `${nav.base}/${nav.user.role === "admin" ? "admin" : "invoices"}`)}">${nav.user.role === "admin" ? "Back office" : "My invoices"}</a>`
      : html`<a href="${at(nav, `${nav.base}/login`)}">Sign in</a>`
    : "";
  return page(
    title,
    html`<header class="bar">
<a class="brand" href="${at(nav, `${nav.base}/`)}">Nordvik</a><span class="tagline">Customer portal</span>
<nav aria-label="Portal"><a href="${at(nav, `${nav.base}/`)}">Home</a>${(nav.links ?? []).map((l) => html`<a href="${at(nav, l.href)}">${l.label}</a>`)}${account}</nav>
</header>
${nav.notice ? html`<aside class="service-notice" role="status"><strong>Service notice</strong> ${oneLine(nav.notice)}</aside>` : ""}
<main${main.customer === undefined ? "" : html` data-customer="${main.customer}"`}${main.role === undefined ? "" : html` data-role="${main.role}"`}${main.csrf === undefined ? "" : html` data-csrf="${main.csrf}"`}${Object.entries(main.data ?? {}).map(([k, v]) => html` data-${k}="${v}"`)}>${body}</main>`,
    nav.theme,
  );
}

export const homePage = (customerCount: number, nav: PortalNav = { base: "" }): string =>
  portal(
    "Customer portal",
    nav,
    html`<h1>Your invoices in one place</h1>
<p class="muted">View your invoices and their status. ${customerCount} customers use the Nordvik customer portal.</p>
${
  nav.base
    ? nav.user
      ? ""
      : html`<p class="actions"><a class="button" href="${at(nav, `${nav.base}/login`)}">Sign in</a><a href="${at(nav, `${nav.base}/reset`)}">Forgot your password?</a></p>`
    : ""
}`,
  );

/**
 * No saved or suggested values on a lesson's inputs: a presenter types payloads, and the browser's
 * and password managers' dropdowns cover the form. autocomplete=off covers the browser; each manager
 * has its own opt-out (1Password, Bitwarden, LastPass, Dashlane). Browsers ignore autocomplete=off on
 * type=password, so a password is a text field masked with CSS (.masked) instead.
 */
/** Field names that don't read as a login (no user, login, email, account, pass or pin), so managers that ignore the opt-outs don't pop up. */
export const FIELD_USER = "customer";
export const FIELD_SECRET = "secret";
export const FIELD_ADDRESS = "address";
export const FIELD_CODE = "code";
export const QUIET = new Safe('autocomplete="off" autocapitalize="none" spellcheck="false" data-1p-ignore data-bwignore data-lpignore="true" data-form-type="other"');

/**
 * The sign-in page. `next` (from `?next=`) rides along in a hidden field; what it does is up to the
 * mode's `loginNext`. `extra` is a lesson's own fields inside the form (a remember-me box, a form
 * token). With `form` false the page has no form (and so no hidden field), only a "Try again" link.
 */
export const loginPage = (nav: PortalNav, message?: string, next = "", extra: Safe | string = "", form = true): string =>
  portal(
    "Sign in",
    nav,
    html`<h1>Sign in to the customer portal</h1>
${message ? html`<p class="alert" role="alert">${message}</p>` : html`<p class="muted">See your invoices and what is still open.</p>`}
${
  form
    ? html`<form method="post" action="${nav.loginAction ?? at(nav, "login")}" class="stack-form" autocomplete="off">
<input type="hidden" name="next" value="${next}">
<label>Customer name<input name="${FIELD_USER}" ${QUIET} required></label>
<label>Password<input name="${FIELD_SECRET}" type="text" class="masked" ${QUIET} required></label>${extra}
<p class="actions"><button type="submit">Sign in</button><a href="${at(nav, "reset")}">Forgot your password?</a></p>
</form>`
    : html`<p class="actions"><a class="button" href="${at(nav, `${nav.base}/login`)}">Try again</a><a href="${at(nav, `${nav.base}/reset`)}">Forgot your password?</a></p>`
}`,
  );

/**
 * The reset page's state: ask for a code, enter it, or done. `message` is an error for the code form;
 * `notice` replaces the default status line (a mode's own answer to a request for a code).
 */
export type ResetState = { stage: "ask"; notice?: string } | { stage: "code"; address: string; message?: string; notice?: string } | { stage: "done" };

/** The neutral answer to a request for a code: the same whether or not the address is registered. */
export const resetNotice = (address: string): string => `If ${address} is registered, we have sent a 6-digit code to it. It is valid for 15 minutes.`;

export const resetPage = (nav: PortalNav, state: ResetState): string =>
  portal(
    "Reset your password",
    nav,
    state.stage === "done"
      ? html`<h1>Reset your password</h1><p class="notice" role="status">Your password has been changed. Anyone signed in with the old one has been signed out.</p><p><a class="button" href="${at(nav, "login")}">Sign in</a></p>`
      : state.stage === "ask"
        ? html`<h1>Reset your password</h1>
${state.notice ? html`<p class="notice" role="status">${state.notice}</p>` : html`<p class="muted">We send a 6-digit code to the address on your account.</p>`}
<form method="post" action="${at(nav, "reset")}" class="row-form" autocomplete="off">
<label>Email address<input name="${FIELD_ADDRESS}" ${QUIET} required></label>
<button type="submit">Send code</button>
</form>`
        : html`<h1>Reset your password</h1>
${state.message ? html`<p class="alert" role="alert">${state.message}</p>` : html`<p class="notice" role="status">${state.notice ?? resetNotice(state.address)}</p>`}
<form method="post" action="${at(nav, "reset")}" class="row-form" autocomplete="off">
<label>Email address<input name="${FIELD_ADDRESS}" value="${state.address}" ${QUIET} required></label>
<label>Code<input name="${FIELD_CODE}" inputmode="numeric" maxlength="6" ${QUIET} required></label>
<label>New password<input name="${FIELD_SECRET}" type="text" class="masked" ${QUIET} required></label>
<button type="submit">Change password</button>
</form>`,
  );

export interface Invoice {
  id?: unknown;
  public_id?: unknown;
  number: unknown;
  description: unknown;
  amount_sek: unknown;
  status: unknown;
  issued: unknown;
}

/** Invoice lists show the latest six: as many one-line rows as fit the frame. */
export const INVOICES_SHOWN = 6;

export const badge = (status: unknown) => {
  const s = String(status ?? "");
  return html`<span class="badge badge-${s.toLowerCase().replace(/[^a-z]/g, "")}">${s}</span>`;
};

/** How a list links each invoice to its own page (a lesson's option; the plain portal lists numbers only). */
export interface InvoiceListOptions {
  linkTo?: (i: Invoice) => string;
  /**
   * A script the page loads (a lesson's option), as a path under the mode's base (`menu.js`); the page
   * then also carries the customer's role on `<main data-role>` for it.
   */
  script?: string;
  /** A cell at the end of each row (a lesson's button); the header gets a hidden "Actions" column. */
  action?: (i: Invoice) => Safe;
}

export function invoicesTable(invoices: Invoice[], opts: InvoiceListOptions): Safe {
  return html`<table class="results">
<thead><tr><th scope="col">Invoice</th><th scope="col">Issued</th><th scope="col">Item</th><th scope="col">Status</th><th scope="col" class="num">Amount</th>${opts.action ? html`<th scope="col"><span class="sr-only">Actions</span></th>` : ""}</tr></thead>
<tbody>${invoices.slice(0, INVOICES_SHOWN).map(
    (i) =>
      html`<tr><td class="nowrap">${opts.linkTo ? html`<a href="${opts.linkTo(i)}">${String(i.number ?? "")}</a>` : String(i.number ?? "")}</td><td class="nowrap">${day(i.issued)}</td><td class="cell-clip muted-cell" title="${String(i.description ?? "")}">${String(i.description ?? "")}</td><td>${badge(i.status)}</td><td class="num">${sekOrText(i.amount_sek)}</td>${opts.action ? html`<td class="act">${opts.action(i)}</td>` : ""}</tr>`,
  )}</tbody>
</table>`;
}

export const invoicesPage = (nav: PortalNav & { user: { username: string; role: string } }, invoices: Invoice[], total: number, opts: InvoiceListOptions = {}): string =>
  portal(
    "My invoices",
    nav,
    html`<div class="head-row"><h1>Welcome back, ${nav.user.username}</h1>
<form method="post" action="${at(nav, `${nav.base}/logout`)}"><button type="submit" class="secondary">Sign out</button></form></div>
${
  invoices.length
    ? html`${invoicesTable(invoices, opts.linkTo ? { ...opts, linkTo: (i) => at(nav, opts.linkTo!(i)) } : opts)}${total > INVOICES_SHOWN ? html`<p class="muted small">Latest ${INVOICES_SHOWN} of ${total} invoices</p>` : ""}`
    : html`<p class="muted">No invoices yet.</p>`
}${opts.script ? html`
<script src="${nav.base}/${opts.script}" defer></script>` : ""}`,
    opts.script ? { role: nav.user.role } : {},
  );

/** The portal's 404 page, for any path no route answers. */
export const notFoundPage = (nav: PortalNav): string =>
  portal(
    "Page not found",
    nav,
    html`<h1>Page not found</h1>
<p class="muted">We couldn't find that page. Check the address, or start again from the home page.</p>
<p><a class="button" href="${at(nav, `${nav.base}/`)}">Go to the home page</a></p>`,
  );

export interface OfficeStats {
  openCount: number;
  openTotal: number;
  customers: number;
}

export interface PortalCustomer {
  username: unknown;
  email: unknown;
  role: unknown;
}

/** The back office lists the first six customers: as many as fit the frame. */
export const CUSTOMERS_SHOWN = 6;

/** The back office's header bar: the brand, a lesson's back-office pages (`links`, hrefs as given) and who is signed in. */
export const officeBar = (nav: PortalNav & { user: { username: string; role: string } }, links: Array<{ href: string; label: string }> = [], hello?: string): Safe =>
  html`<header class="bar">
<a class="brand" href="${at(nav, `${nav.base}/admin`)}">Nordvik</a><span class="tagline">Portal back office</span>
${links.length ? html`<nav aria-label="Back office">${links.map((l) => html`<a href="${at(nav, l.href)}">${l.label}</a>`)}</nav>` : ""}<div class="who"><span class="greeting">${hello === undefined ? html`Welcome back, ${nav.user.username}` : html`Hello, ${hello}`}</span><span class="role">${nav.user.role}</span>
<form method="post" action="${at(nav, `${nav.base}/logout`)}"><button type="submit" class="secondary">Sign out</button></form></div>
</header>`;

export const adminPage = (
  nav: PortalNav & { user: { username: string; role: string } },
  stats: OfficeStats,
  customers: PortalCustomer[],
  total: number,
  links: Array<{ href: string; label: string }> = [],
  hello?: string,
): string =>
  page(
    "Back office",
    html`${officeBar(nav, links, hello)}
<main><h1 class="sr-only">Back office</h1>
<div class="stats">
<div><span class="stat-label">Open invoices</span><span class="stat-value">${stats.openCount}</span></div>
<div><span class="stat-label">Outstanding</span><span class="stat-value">${sek(stats.openTotal)}</span></div>
<div><span class="stat-label">Customers</span><span class="stat-value">${stats.customers}</span></div>
</div>
<ul class="people">${customers.slice(0, CUSTOMERS_SHOWN).map(
      (c) =>
        html`<li><span class="person">${String(c.username ?? "")}${c.role === "admin" ? html` <span class="role">admin</span>` : ""}</span><span class="email" title="${String(c.email ?? "")}">${String(c.email ?? "")}</span></li>`,
    )}</ul>${total > CUSTOMERS_SHOWN ? html`<p class="muted small">Showing ${CUSTOMERS_SHOWN} of ${total} customers</p>` : ""}
</main>`,
  );
