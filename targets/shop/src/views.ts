// Server-rendered views. Every interpolated value goes through the auto-escaping `html` tag:
// this shop's bug is SQL injection, not cross-site scripting.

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
const day = (d: Date | string) => new Date(d).toISOString().slice(0, 10);

function page(title: string, bodyClass: string, body: Safe): string {
  return html`<!doctype html>
<html lang="en" data-presenter-origin="${presenterOrigin}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title} · Nordvik</title>
<link rel="stylesheet" href="/static/nordvik.css">
<script src="/static/frame.js" defer></script>
</head>
<body class="${bodyClass}">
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
      ? html`<a href="${nav.base}/account">${nav.user}</a>`
      : html`<a href="${nav.base}/login">Sign in</a>`
    : "";
  return page(
    title,
    "store",
    html`<header class="topbar">
<a class="brand" href="${nav.base}/"><span class="brand-mark" aria-hidden="true"></span>Nordvik</a>
<nav aria-label="Shop"><a href="${nav.base}/">Shop</a>${account}</nav>
</header>
<main>${body}</main>
<footer class="footer">
<div><strong>Nordvik AB</strong><br>Strandvägen 12, 114 56 Stockholm</div>
<div>Customer service<br>Weekdays 9–17 · kundservice@nordvik.example</div>
<div>Free shipping over 500 SEK<br>30-day returns</div>
</footer>`,
  );
}

export interface Product {
  name: string;
  price_sek: number;
  description: string;
}

export const homePage = (products: Product[], nav: ShopNav = { base: "" }): string =>
  storefront(
    "Shop",
    nav,
    html`<section class="hero">
<p class="eyebrow">Winter collection</p>
<h1>Made for long Nordic evenings</h1>
<p>Wool, birch and linen from small workshops across Sweden and Norway.</p>
</section>
<h2 class="section-title">All products</h2>
<div class="grid">${products.map(
      (p) => html`<article class="card"><div class="card-img" aria-hidden="true"></div><h3>${p.name}</h3><p>${p.description}</p><span class="price">${sek(p.price_sek)}</span></article>`,
    )}</div>`,
  );

export const loginPage = (nav: ShopNav, message?: string): string =>
  storefront(
    "Sign in",
    nav,
    html`<div class="auth">
<section class="auth-card">
<h1>Sign in</h1>
<p class="muted">Welcome back to Nordvik. Sign in to see your orders.</p>
${message ? html`<p class="alert" role="alert">${message}</p>` : ""}
<form method="post" action="login">
<label>Username<input name="username" autocomplete="username" required></label>
<label>Password<input name="password" type="password" autocomplete="current-password" required></label>
<button type="submit">Sign in</button>
</form>
</section>
<aside class="auth-aside">
<h2>Member benefits</h2>
<ul><li>Order history and tracking</li><li>Free shipping over 500 SEK</li><li>Early access to the winter sale</li></ul>
</aside>
</div>`,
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

const statusBadge = (s: string) => html`<span class="badge badge-${s.toLowerCase()}">${s}</span>`;

function ordersTable(orders: Order[], withCustomer: boolean): Safe {
  return html`<div class="table-wrap"><table>
<thead><tr><th scope="col">Order</th><th scope="col">Date</th>${withCustomer ? html`<th scope="col">Customer</th>` : ""}<th scope="col">Items</th><th scope="col">Status</th><th scope="col" class="num">Total</th></tr></thead>
<tbody>${orders.map(
    (o) =>
      html`<tr><td>#${10000 + o.id}</td><td class="date">${day(o.placed_at)}</td>${withCustomer ? html`<td>${o.username}<span class="sub">${o.email}</span></td>` : ""}<td>${o.items}</td><td>${statusBadge(o.status)}</td><td class="num">${sek(o.total_sek)}</td></tr>`,
  )}</tbody>
</table></div>`;
}

export const accountPage = (nav: ShopNav & { user: string }, orders: Order[]): string =>
  storefront(
    "My account",
    nav,
    html`<div class="account-head">
<div><p class="eyebrow">My account</p><h1>Welcome back, ${nav.user}</h1></div>
<form method="post" action="${nav.base}/logout"><button type="submit" class="secondary">Sign out</button></form>
</div>
<h2 class="section-title">Your orders</h2>
${orders.length ? ordersTable(orders, false) : html`<p class="muted">No orders yet.</p>`}`,
  );

// ---- back office -------------------------------------------------------------------------------

export type OfficeSection = "dashboard" | "orders" | "customers";

function office(title: string, section: OfficeSection, base: string, user: { username: string; role: string }, body: Safe): string {
  const link = (s: OfficeSection, href: string, label: string) =>
    html`<a href="${base}${href}"${s === section ? new Safe(' aria-current="page"') : ""}>${label}</a>`;
  return page(
    title,
    "office",
    html`<header class="office-bar">
<a class="brand" href="${base}/admin"><span class="brand-mark" aria-hidden="true"></span>Nordvik <span class="brand-sub">Back office</span></a>
<div class="who"><span class="greeting">Welcome back, ${user.username}</span><span class="role">${user.role}</span>
<form method="post" action="${base}/logout"><button type="submit" class="secondary small">Sign out</button></form></div>
</header>
<div class="office-body">
<nav class="side" aria-label="Back office">${link("dashboard", "/admin", "Dashboard")}${link("orders", "/admin/orders", "Orders")}${link("customers", "/admin/customers", "Customers")}<a href="${base}/">View shop</a></nav>
<main>${body}</main>
</div>`,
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
    html`<h1>Dashboard</h1>
<div class="tiles">
<div class="tile"><span class="tile-label">Revenue</span><span class="tile-value">${sek(stats.revenue)}</span></div>
<div class="tile"><span class="tile-label">Orders</span><span class="tile-value">${stats.orders}</span></div>
<div class="tile"><span class="tile-label">Customers</span><span class="tile-value">${stats.customers}</span></div>
<div class="tile"><span class="tile-label">To ship</span><span class="tile-value">${stats.open}</span></div>
</div>
<h2 class="section-title">Recent orders</h2>
${ordersTable(recent, true)}`,
  );

export const ordersPage = (base: string, user: { username: string; role: string }, orders: Order[]): string =>
  office("Orders", "orders", base, user, html`<h1>Orders</h1>${ordersTable(orders, true)}`);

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
    html`<h1>Customers</h1>
<div class="table-wrap"><table>
<thead><tr><th scope="col">Username</th><th scope="col">Email</th><th scope="col">Role</th><th scope="col" class="num">Orders</th><th scope="col" class="num">Spent</th></tr></thead>
<tbody>${customers.map(
      (c) => html`<tr><td>${c.username}</td><td>${c.email}</td><td>${c.role}</td><td class="num">${c.orders}</td><td class="num">${sek(c.spent)}</td></tr>`,
    )}</tbody>
</table></div>`,
  );
