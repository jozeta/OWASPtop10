// Server-rendered views. Every interpolated value goes through the auto-escaping `html` tag:
// this shop's bug is SQL injection, not cross-site scripting.
//
// The shop is shown in the presenter's Victim pane, a frame roughly 700 × 200–300 px, so every page
// is a simple, compact web app that fits it without scrolling: short lists, one-row forms.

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
const presenterOrigin = process.env["PRESENTER_ORIGIN"] ?? "http://127.0.0.1:8080";

const sek = (n: number) => `${new Intl.NumberFormat("en-GB").format(Math.round(n)).replace(/,/g, " ")} SEK`;
const pad = (n: number) => String(n).padStart(2, "0");
/** The calendar day as stored: mysql2 reads DATETIME in the process's zone, so use the local fields. */
const day = (d: Date | string) => {
  const t = d instanceof Date ? d : new Date(d);
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
};

function page(title: string, body: Safe): string {
  return html`<!doctype html>
<html lang="en" data-presenter-origin="${presenterOrigin}">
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

/** Where the storefront's links point: a lesson mode's own prefix, or the plain shop. */
export interface ShopNav {
  /** `/v/<variant>/<mode>` inside a lesson, "" for the plain shop at `/`. */
  base: string;
  /** The signed-in user's name, if any. */
  user?: string;
}

function storefront(title: string, nav: ShopNav, body: Safe): string {
  const account = nav.base
    ? nav.user
      ? html`<a href="${nav.base}/account">My account</a>`
      : html`<a href="${nav.base}/login">Sign in</a>`
    : "";
  return page(
    title,
    html`<header class="bar">
<a class="brand" href="${nav.base}/">Nordvik</a><span class="tagline">Nordic home goods</span>
<nav aria-label="Shop"><a href="${nav.base}/">Shop</a>${account}</nav>
</header>
<main>${body}</main>`,
  );
}

export interface Product {
  name: string;
  price_sek: number;
  description: string;
}

/** The storefront shows six products: as many as fit the frame. */
export const FEATURED = 6;

export const homePage = (products: Product[], nav: ShopNav = { base: "" }): string =>
  storefront(
    "Shop",
    nav,
    html`<h1>Winter favourites</h1>
<div class="grid">${products.slice(0, FEATURED).map(
      (p) => html`<article class="card"><h2>${p.name}</h2><span class="price">${sek(p.price_sek)}</span></article>`,
    )}</div>`,
  );

/**
 * No saved or suggested values on a lesson's inputs: a presenter types payloads, and the browser's
 * and password managers' dropdowns cover the form. autocomplete=off covers the browser; each manager
 * has its own opt-out (1Password, Bitwarden, LastPass, Dashlane). Browsers ignore autocomplete=off on
 * type=password, so the password is a text field masked with CSS (.masked) instead.
 */
/** Field names that don't read as a login (no user, login, email, account, pass or pin), so managers that ignore the opt-outs don't pop up. */
export const FIELD_USER = "customer";
export const FIELD_SECRET = "secret";
const QUIET = new Safe('autocomplete="off" autocapitalize="none" spellcheck="false" data-1p-ignore data-bwignore data-lpignore="true" data-form-type="other"');

export const loginPage = (nav: ShopNav, message?: string): string =>
  storefront(
    "Sign in",
    nav,
    html`<h1>Sign in to your account</h1>
${message ? html`<p class="alert" role="alert">${message}</p>` : html`<p class="muted">Track your orders and check out faster.</p>`}
<form method="post" action="login" class="stack-form" autocomplete="off">
<label>Username<input name="${FIELD_USER}" ${QUIET} required></label>
<label>Password<input name="${FIELD_SECRET}" type="text" class="masked" ${QUIET} required></label>
<button type="submit">Sign in</button>
</form>`,
  );

export interface Order {
  id: number;
  placed_at: Date | string;
  status: string;
  items: number;
  total_sek: number;
  username?: string;
  email?: string;
}

function ordersTable(orders: Order[], withCustomer: boolean): Safe {
  // The wrapper scrolls sideways in a narrow frame (the page's own scrollbar is hidden).
  return html`<div class="table-wrap"><table>
<thead><tr><th scope="col">Order</th><th scope="col">Date</th>${withCustomer ? html`<th scope="col">Customer</th>` : ""}<th scope="col">Status</th><th scope="col" class="num">Total</th></tr></thead>
<tbody>${orders.map(
    (o) =>
      html`<tr><td>#${10000 + o.id}</td><td class="nowrap">${day(o.placed_at)}</td>${withCustomer ? html`<td>${o.email}</td>` : ""}<td><span class="badge badge-${o.status.toLowerCase()}">${o.status}</span></td><td class="num">${sek(o.total_sek)}</td></tr>`,
  )}</tbody>
</table></div>`;
}

/** "Latest 3 of 5 orders": a short list always says it is one. */
const latest = (shown: number, total: number) => (total > shown ? html`<p class="muted small">Latest ${shown} of ${total} orders</p>` : "");

/** My account and the dashboard list the latest three: as many as fit the frame. */
export const RECENT_SHOWN = 3;

export const accountPage = (nav: ShopNav & { user: string }, orders: Order[]): string =>
  storefront(
    "My account",
    nav,
    html`<div class="head-row"><h1>Welcome back, ${nav.user}</h1>
<form method="post" action="${nav.base}/logout"><button type="submit" class="secondary">Sign out</button></form></div>
${orders.length ? html`${ordersTable(orders.slice(0, RECENT_SHOWN), false)}${latest(RECENT_SHOWN, orders.length)}` : html`<p class="muted">No orders yet.</p>`}`,
  );

// ---- back office -------------------------------------------------------------------------------

export type OfficeSection = "dashboard" | "orders" | "customers";

function office(title: string, section: OfficeSection, base: string, user: { username: string; role: string }, body: Safe): string {
  const tab = (s: OfficeSection, href: string, label: string) =>
    html`<a href="${base}${href}"${s === section ? new Safe(' aria-current="page"') : ""}>${label}</a>`;
  return page(
    title,
    html`<header class="bar office-bar">
<a class="brand" href="${base}/admin">Nordvik</a><span class="tagline">Back office</span>
<div class="who"><span class="greeting">Welcome back, ${user.username}</span><span class="role">${user.role}</span>
<form method="post" action="${base}/logout"><button type="submit" class="secondary">Sign out</button></form></div>
</header>
<nav class="tabs" aria-label="Back office">${tab("dashboard", "/admin", "Dashboard")}${tab("orders", "/admin/orders", "Orders")}${tab("customers", "/admin/customers", "Customers")}<a href="${base}/">View shop</a></nav>
<main><h1 class="sr-only">${title}</h1>${body}</main>`,
  );
}

export interface Stats {
  revenue: number;
  orders: number;
  customers: number;
  open: number;
}

export const dashboardPage = (base: string, user: { username: string; role: string }, stats: Stats, recent: Order[]): string =>
  office(
    "Dashboard",
    "dashboard",
    base,
    user,
    html`<div class="stats">
<div><span class="stat-label">Revenue</span><span class="stat-value">${sek(stats.revenue)}</span></div>
<div><span class="stat-label">Orders</span><span class="stat-value">${stats.orders}</span></div>
<div><span class="stat-label">Customers</span><span class="stat-value">${stats.customers}</span></div>
<div><span class="stat-label">To ship</span><span class="stat-value">${stats.open}</span></div>
</div>
${ordersTable(recent.slice(0, RECENT_SHOWN), true)}${latest(RECENT_SHOWN, stats.orders)}`,
  );

/** The Orders page lists the latest five: as many as fit the frame. */
export const ORDERS_SHOWN = 5;

export const ordersPage = (base: string, user: { username: string; role: string }, orders: Order[]): string =>
  office(
    "Orders",
    "orders",
    base,
    user,
    html`${ordersTable(orders.slice(0, ORDERS_SHOWN), true)}${latest(ORDERS_SHOWN, orders.length)}`,
  );

export interface Customer {
  username: string;
  email: string;
  role: string;
  orders: number;
  spent: number;
}

export const customersPage = (base: string, user: { username: string; role: string }, customers: Customer[]): string =>
  office(
    "Customers",
    "customers",
    base,
    user,
    html`<ul class="people">${customers.map(
      (c) => html`<li><span class="person">${c.username}${c.role === "admin" ? html` <span class="role">admin</span>` : ""}</span><span class="email">${c.email}</span></li>`,
    )}</ul>`,
  );
