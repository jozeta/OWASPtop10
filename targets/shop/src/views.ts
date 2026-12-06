// Server-rendered views. Every interpolated value goes through the auto-escaping `html` tag:
// this shop's bug is SQL injection, not cross-site scripting.
//
// The shop is shown in the presenter's Victim pane, a frame roughly 700 × 200–300 px, so every page
// is a simple, compact web app that fits it without scrolling: short lists, one-row forms.

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** HTML-encodes `& < > " '`. */
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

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
/** The only origin allowed to frame the shop; also the `frame-ancestors` of the strict CSP. */
export const presenterOrigin = process.env["PRESENTER_ORIGIN"] ?? "http://127.0.0.1:8080";

export const sek = (n: number) => `${new Intl.NumberFormat("en-GB").format(Math.round(n)).replace(/,/g, " ")} SEK`;
/** `sek(v)` for numbers, plain text for anything else (a UNION result puts any value in a price cell). */
export const sekOrText = (v: unknown): string => (typeof v === "number" ? sek(v) : String(v ?? ""));
const pad = (n: number) => String(n).padStart(2, "0");
/** The calendar day as stored: mysql2 reads DATETIME in the process's zone, so use the local fields. */
const day = (d: Date | string) => {
  const t = d instanceof Date ? d : new Date(d);
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
};

/** The bare document every Nordvik page sits in (a tool's own page, the profiler, uses it without the shop's bar). */
export function page(title: string, body: Safe): string {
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
  /** Extra header links (a lesson's own pages), shown between Shop and Sign in. */
  links?: Array<{ href: string; label: string }>;
  /** Extra back-office entries (hrefs include the base), after Customers. */
  officeLinks?: Array<{ href: string; label: string }>;
  /** Markup after `<main>` on every page of the mode (A05's developer toolbar strip). */
  afterMain?: Safe | undefined;
  /** A product's picture, by its row (A05's assets bucket); the cards show none when it is missing or undefined. */
  productImage?: ProductImage | undefined;
}

/** A product's picture's address, or undefined for a product without one. */
export type ProductImage = (p: { id?: unknown }) => string | undefined;

/** One product card: an optional picture (decorative: the name is beside it), the name and the price. */
const productCard = (p: { id?: unknown; name: unknown; price_sek: unknown }, image?: ProductImage): Safe => {
  const src = image?.(p);
  const name = String(p.name ?? "");
  const text = html`<h2 title="${name}">${name}</h2><span class="price">${sekOrText(p.price_sek)}</span>`;
  return src
    ? html`<article class="card has-img"><img class="card-img" src="${src}" alt="" width="64" height="48"><div>${text}</div></article>`
    : html`<article class="card">${text}</article>`;
};

/** A storefront page: the shop's header bar over `body`. */
export function storefront(title: string, nav: ShopNav, body: Safe): string {
  const account = nav.base
    ? nav.user
      ? html`<a href="${nav.base}/account">My account</a>`
      : html`<a href="${nav.base}/login">Sign in</a>`
    : "";
  return page(
    title,
    html`<header class="bar">
<a class="brand" href="${nav.base}/">Nordvik</a><span class="tagline">Nordic home goods</span>
<nav aria-label="Shop"><a href="${nav.base}/">Shop</a>${(nav.links ?? []).map((l) => html`<a href="${l.href}">${l.label}</a>`)}${account}</nav>
</header>
<main>${body}</main>${nav.afterMain ?? ""}`,
  );
}

export interface Product {
  id?: number;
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
<div class="grid">${products.slice(0, FEATURED).map((p) => productCard(p, nav.productImage))}</div>`,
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
export const QUIET = new Safe('autocomplete="off" autocapitalize="none" spellcheck="false" data-1p-ignore data-bwignore data-lpignore="true" data-form-type="other"');

export const loginPage = (nav: ShopNav, message?: string, notice?: Safe): string =>
  storefront(
    "Sign in",
    nav,
    html`<h1>Sign in to your account</h1>
${notice ? html`<p class="notice" role="status">${notice}</p>` : ""}
${message ? html`<p class="alert" role="alert">${message}</p>` : notice ? "" : html`<p class="muted">Track your orders and check out faster.</p>`}
<form method="post" action="login" class="stack-form" autocomplete="off">
<label>Customer name<input name="${FIELD_USER}" ${QUIET} required></label>
<label>Password<input name="${FIELD_SECRET}" type="text" class="masked" ${QUIET} required></label>
<button type="submit">Sign in</button>
</form>`,
  );

/** Rows per page of a results list: as many one-line rows as fit the frame. */
export const RESULTS_PER_PAGE = 6;

/**
 * Search or filter results as one-line rows (name, description cut with an ellipsis, price) with
 * "Showing a-b of N" and a next link. The cells may hold anything an injected query returns, so
 * they are escaped like every other value.
 */
export function resultsList(rows: Array<{ name: unknown; price_sek: unknown; description: unknown }>, page: number, total: number, nextHref?: string, perPage = RESULTS_PER_PAGE): Safe {
  const first = (page - 1) * perPage;
  const shown = rows.slice(0, perPage);
  const range = shown.length ? `${first + 1}\u2013${first + shown.length}` : "0";
  return html`<table class="results${perPage > RESULTS_PER_PAGE ? " dense" : ""}"><tbody>${shown.map(
    (r) => html`<tr><td class="cell-clip">${String(r.name ?? "")}</td><td class="cell-clip muted-cell">${String(r.description ?? "")}</td><td class="num">${sekOrText(r.price_sek)}</td></tr>`,
  )}</tbody></table>
<p class="pager muted small"><span>Showing ${range} of ${total}</span>${nextHref ? html` <a href="${nextHref}">Next</a>` : ""}</p>`;
}

/**
 * "Search": a one-field form and, below it, the results list or a message (plain text, escaped).
 * An XSS lesson's mode passes `term`: the heading that repeats the search term and the script that
 * follows it, both rendered by the mode itself (escaped or not). The input's `value` is escaped in
 * every mode.
 */
export const searchPage = (nav: ShopNav, q: string, content: Safe | string, term?: { heading: Safe; script: Safe }): string =>
  storefront(
    "Search",
    nav,
    html`<form method="get" action="search" class="stack-form search-form" role="search" autocomplete="off">
<label>Search products<input name="q" value="${q}" ${QUIET}></label>
<button type="submit">Search</button>
</form>
${term?.heading ?? ""}${content}${term?.script ?? ""}`,
  );

/** A plain page with a heading and one message (a refused or empty request, a confirmation). */
export const noticePage = (nav: ShopNav, title: string, message: string): string =>
  storefront(title, nav, html`<h1>${title}</h1><p class="muted">${message}</p>`);

export interface Order {
  id: number;
  placed_at: Date | string;
  status: string;
  items: number;
  total_sek: number;
  username?: string;
  email?: string;
}

export function ordersTable(orders: Order[], withCustomer: boolean): Safe {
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
export const latest = (shown: number, total: number) => (total > shown ? html`<p class="muted small">Latest ${shown} of ${total} orders</p>` : "");

/** My account and the dashboard list the latest three: as many as fit the frame. */
export const RECENT_SHOWN = 3;

export const accountPage = (nav: ShopNav & { user: string }, orders: Order[], notice?: string): string =>
  storefront(
    "My account",
    nav,
    html`<div class="head-row"><h1>Welcome back, ${nav.user}</h1>
<form method="post" action="${nav.base}/logout"><button type="submit" class="secondary">Sign out</button></form></div>
${notice ? html`<p class="check-result check-free" role="status">${notice}</p>` : ""}
${orders.length ? html`${ordersTable(orders.slice(0, RECENT_SHOWN), false)}${latest(RECENT_SHOWN, orders.length)}` : html`<p class="muted">No orders yet.</p>`}`,
  );

// ---- back office -------------------------------------------------------------------------------

export type OfficeSection = "dashboard" | "orders" | "customers" | "support";

function office(title: string, section: OfficeSection, nav: ShopNav, user: { username: string; role: string }, body: Safe): string {
  const base = nav.base;
  const tab = (s: OfficeSection, href: string, label: string) =>
    html`<a href="${base}${href}"${s === section ? new Safe(' aria-current="page"') : ""}>${label}</a>`;
  return page(
    title,
    html`<header class="bar office-bar">
<a class="brand" href="${base}/admin">Nordvik</a><span class="tagline">Back office</span>
<div class="who"><span class="greeting">Welcome back, ${user.username}</span><span class="role">${user.role}</span>
<form method="post" action="${base}/logout"><button type="submit" class="secondary">Sign out</button></form></div>
</header>
<nav class="tabs" aria-label="Back office">${tab("dashboard", "/admin", "Dashboard")}${tab("orders", "/admin/orders", "Orders")}${tab("customers", "/admin/customers", "Customers")}${(nav.links ?? []).map((l) => html`<a href="${l.href}">${l.label}</a>`)}${(nav.officeLinks ?? []).map(
      (l) => html`<a href="${l.href}"${l.href === `${base}/admin/${section}` ? new Safe(' aria-current="page"') : ""}>${l.label}</a>`,
    )}<a href="${base}/">View shop</a></nav>
<main><h1 class="sr-only">${title}</h1>${body}</main>${nav.afterMain ?? ""}`,
  );
}

export interface Stats {
  revenue: number;
  orders: number;
  customers: number;
  open: number;
}

export const dashboardPage = (nav: ShopNav, user: { username: string; role: string }, stats: Stats, recent: Order[]): string =>
  office(
    "Dashboard",
    "dashboard",
    nav,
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

export const ordersPage = (nav: ShopNav, user: { username: string; role: string }, orders: Order[]): string =>
  office(
    "Orders",
    "orders",
    nav,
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

/** The Customers page lists the first eight: as many as fit the frame. */
export const CUSTOMERS_SHOWN = 8;

export const customersPage = (nav: ShopNav, user: { username: string; role: string }, customers: Customer[], total: number = customers.length): string =>
  office(
    "Customers",
    "customers",
    nav,
    user,
    html`<ul class="people">${customers.map(
      (c) => html`<li><span class="person">${c.username}${c.role === "admin" ? html` <span class="role">admin</span>` : ""}</span><span class="email">${c.email}</span></li>`,
    )}</ul>${total > customers.length ? html`<p class="muted small">Showing ${customers.length} of ${total} customers</p>` : ""}`,
  );

// ---- track your order ---------------------------------------------------------------------------

export type TrackResult = { kind: "found"; order: Order } | { kind: "none" } | { kind: "error"; shown: string; generic?: true };

/** The found order; a UNION result can put NULL or text in any column, so nothing assumes the type. */
const trackCard = (o: Order) => {
  const status = String(o.status ?? "");
  return html`<p class="order-card"><strong>Order #${typeof o.id === "number" ? 10000 + o.id : String(o.id ?? "")}</strong> · <span class="badge badge-${status.toLowerCase()}">${status}</span> · ${String(o.items ?? "")} items · ${sekOrText(o.total_sek)}</p>`;
};

/** "Track your order": a one-field form and, below it, the order, "not found" or the error the shop prints. */
export const trackPage = (nav: ShopNav, order: string, result?: TrackResult): string =>
  storefront(
    "Track your order",
    nav,
    html`<h1>Track your order</h1>
<form method="get" action="track" class="stack-form" autocomplete="off">
<label>Order number<input name="order" value="${order}" ${QUIET} required></label>
<button type="submit">Track</button>
</form>
${result?.kind === "found"
  ? trackCard(result.order)
  : result?.kind === "none"
    ? html`<p class="muted">We couldn't find that order.</p>`
    : result?.kind === "error"
      ? html`<p class="banner-error" role="alert">We couldn't look up that order${result.generic ? ". " : ": "}${result.shown}</p>`
      : ""}`,
  );

// ---- sign-up: is this username free? ------------------------------------------------------------

/** "Sign up": a one-field check and, below it, the one-line answer (and, when free, a way on). */
export const registerPage = (nav: ShopNav, name: string, taken?: boolean): string =>
  storefront(
    "Sign up",
    nav,
    html`<h1>Create your account</h1>
<form method="get" action="register" class="stack-form" autocomplete="off">
<label>Choose a customer name<input name="${FIELD_USER}" value="${name}" ${QUIET} required></label>
<button type="submit">Check</button>
</form>
${taken === undefined
  ? ""
  : taken
    ? html`<p class="check-result check-taken" role="status">That username is already taken.</p>`
    : html`<p class="check-result check-free" role="status">That username is available.</p>
<p class="muted small">Accounts are created in store this season. <a href="login">Create account</a></p>`}`,
  );

// ---- sign-up and change password ----------------------------------------------------------------

export const FIELD_ADDRESS = "address";

/** "Create your account": username, email address and password; a refusal shows above the form. */
export const signupPage = (nav: ShopNav, message?: string, values: { customer?: string; address?: string } = {}): string =>
  storefront(
    "Sign up",
    nav,
    html`<h1>Create your account</h1>
${message ? html`<p class="alert" role="alert">${message}</p>` : ""}
<form method="post" action="register" class="stack-form compact-form" autocomplete="off">
<label>Choose a customer name<input name="${FIELD_USER}" value="${values.customer ?? ""}" ${QUIET} required maxlength="64"></label>
<label>Email address<input name="${FIELD_ADDRESS}" value="${values.address ?? ""}" ${QUIET} required maxlength="128"></label>
<label>Choose a password<input name="${FIELD_SECRET}" type="text" class="masked" ${QUIET} required></label>
<button type="submit">Sign up</button>
</form>`,
  );

/** "Change password": one field for the new password. */
export const passwordPage = (nav: ShopNav, message?: string): string =>
  storefront(
    "Change password",
    nav,
    html`<h1>Change your password</h1>
${message ? html`<p class="alert" role="alert">${message}</p>` : ""}
<form method="post" action="password" class="stack-form" autocomplete="off">
<label>New password<input name="${FIELD_SECRET}" type="text" class="masked" ${QUIET} required></label>
<button type="submit">Change password</button>
</form>`,
  );

// ---- Nordvik Club -------------------------------------------------------------------------------

export const FIELD_MEMBER = "member";
export const FIELD_CODE = "code";

/** "Nordvik Club": member name and code; a refusal shows above the form. The code is shown as typed. */
export const clubLoginPage = (nav: ShopNav, message?: string): string =>
  storefront(
    "Nordvik Club",
    nav,
    html`<h1>Nordvik Club</h1>
${message ? html`<p class="alert" role="alert">${message}</p>` : html`<p class="muted">Sign in with your member name and code.</p>`}
<form method="post" action="login" class="stack-form" autocomplete="off">
<label>Member name<input name="${FIELD_MEMBER}" ${QUIET} required></label>
<label>Member code<input name="${FIELD_CODE}" type="text" ${QUIET} required></label>
<button type="submit">Sign in</button>
</form>`,
  );

export interface ClubMember {
  name: string;
  tier: string;
  points: number;
  vouchers: Array<{ code: string; text: string }>;
}

/** The member's page: tier, points and vouchers, as many as fit the frame. */
export const clubPage = (nav: ShopNav, m: ClubMember, opts: { scriptSrc?: string; logoutAction?: string } = {}): string =>
  storefront(
    "Nordvik Club",
    nav,
    html`<div class="head-row"><h1>Welcome back, ${m.name}</h1>
<form method="post" action="${opts.logoutAction ?? `${nav.base}/club/logout`}"><button type="submit" class="secondary">Sign out</button></form></div>
<p><span class="badge">${m.tier}</span> <span class="muted">${new Intl.NumberFormat("en-GB").format(m.points).replace(/,/g, " ")} points</span></p>
${m.vouchers.length
  ? html`<div class="table-wrap"><table>
<thead><tr><th scope="col">Voucher</th><th scope="col">Offer</th></tr></thead>
<tbody>${m.vouchers.slice(0, 3).map((v) => html`<tr><td>${v.code}</td><td>${v.text}</td></tr>`)}</tbody>
</table></div>`
  : html`<p class="muted">No vouchers right now.</p>`}${opts.scriptSrc ? html`<script src="${opts.scriptSrc}" defer></script>` : ""}`,
  );

// ---- products by category -----------------------------------------------------------------------

/** "Products": one tab per category and, below them, the category's products as cards (or a message). */
export const productsPage = (
  nav: ShopNav,
  categories: Array<{ id: number; name: string }>,
  selected: string,
  content: Safe | string,
): string =>
  storefront(
    "Products",
    nav,
    html`<nav class="tabs cat-tabs" aria-label="Categories">${categories.map(
      (c) => html`<a href="products?category=${c.id}"${String(c.id) === selected ? new Safe(' aria-current="page"') : ""}>${c.name}</a>`,
    )}</nav>
${content}`,
  );

/** Up to FEATURED cards (a long name is cut with an ellipsis, its full text in `title`); more rows get a "Showing 6 of N" line. */
export const productCards = (products: Array<{ id?: unknown; name: unknown; price_sek: unknown }>, image?: ProductImage): Safe =>
  html`<div class="grid">${products.slice(0, FEATURED).map((p) => productCard(p, image))}</div>${products.length > FEATURED ? html`<p class="muted small">Showing ${FEATURED} of ${products.length}</p>` : ""}`;

// ---- pages the XSS lessons build on -------------------------------------------------------------
// A lesson's mode renders the user-controlled parts (a review, a search heading, a gift card note)
// itself, escaped or not, and passes them in as `Safe`. Everything else here is escaped as usual.

export interface ProductDetail extends Product {
  id?: number;
}

/** One product: name, price, "In stock", the reviews (each a `<li>` rendered by the mode) and a review form. */
export const productPage = (nav: ShopNav, product: ProductDetail, reviews: Safe[], formMessage?: string): string =>
  storefront(
    product.name,
    nav,
    html`<div class="head-row"><h1>${product.name}</h1><span class="price">${sek(product.price_sek)}</span></div>
<p class="stock">In stock, ships in 2–3 days</p>
<ul class="reviews">${reviews}</ul>
${formMessage ? html`<p class="muted small" role="status">${formMessage}</p>` : ""}
<form method="post" action="${nav.base}/product/${product.id ?? ""}/reviews" class="review-form" autocomplete="off">
<label>Nickname<input name="nickname" maxlength="24" ${QUIET} required></label>
<label>Review<input name="review" ${QUIET} required></label>
<label>Stars<select name="stars"><option>5</option><option>4</option><option>3</option><option>2</option><option>1</option></select></label>
<button type="submit">Post</button>
</form>`,
  );

/** "Find a store": a city form (GET), a line for the result and an empty list the page's script fills. */
export const storesPage = (nav: ShopNav, scriptSrc: string): string =>
  storefront(
    "Find a store",
    nav,
    html`<h1>Find a store</h1>
<form method="get" action="stores" class="stack-form search-form" autocomplete="off">
<label>City<input name="city" ${QUIET}></label>
<button type="submit">Find</button>
</form>
<p class="stores-near muted small"></p>
<ul class="store-list"></ul>
<script src="${scriptSrc}" defer></script>`,
  );

/** "Contact support": topic, optional order number and message. */
export const supportPage = (nav: ShopNav, message?: string): string =>
  storefront(
    "Contact support",
    nav,
    html`<h1>Contact support</h1>
${message ? html`<p class="check-result check-free" role="status">${message}</p>` : ""}
<form method="post" action="${nav.base}/support" class="stack-form compact-form" autocomplete="off">
<label>Topic<select name="topic"><option>Order</option><option>Delivery</option><option>Other</option></select></label>
<label>Order number (optional)<input name="order" maxlength="16" ${QUIET}></label>
<label>Message<input name="message" ${QUIET} required></label>
<button type="submit">Send</button>
</form>`,
  );

export interface SupportRow {
  topic: string;
  order: string;
  when: string;
  /** Rendered by the mode: escaped or not. */
  body: Safe;
}

/** The back office's Support inbox: the latest five messages as one-line rows. */
export const SUPPORT_SHOWN = 5;

export const supportInboxPage = (nav: ShopNav, user: { username: string; role: string }, rows: SupportRow[]): string =>
  office(
    "Support",
    "support",
    nav,
    user,
    html`<table class="inbox"><thead><tr><th scope="col">Topic</th><th scope="col">Order</th><th scope="col">Received</th><th scope="col">Message</th></tr></thead>
<tbody>${rows.slice(0, SUPPORT_SHOWN).map(
      (r) => html`<tr><td class="nowrap">${r.topic}</td><td class="nowrap">${r.order}</td><td class="nowrap">${r.when}</td><td class="cell-clip">${r.body}</td></tr>`,
    )}</tbody></table>`,
  );

/** The amounts a gift card can have, in SEK. */
export const GIFT_AMOUNTS = ["250", "500", "1000"] as const;

/** The gift card designer: a form (recipient, message, amount) and, once one is made, the card; `to` and `note` are rendered by the mode. */
export const giftcardPage = (nav: ShopNav, card?: { to: Safe; note: Safe; amount: string }, message?: string): string =>
  storefront(
    "Gift card",
    nav,
    html`<h1>Nordvik gift card</h1>
<form method="get" action="${nav.base}/giftcard" class="gift-form" autocomplete="off">
<label>To<input name="to" maxlength="40" ${QUIET} required></label>
<label>Message<input name="note" maxlength="300" ${QUIET} required></label>
<label>Amount<select name="amount">${GIFT_AMOUNTS.map((a) => html`<option value="${a}">${sek(Number(a))}</option>`)}</select></label>
<button type="submit">Preview</button>
</form>
${message ? html`<p class="muted" role="status">${message}</p>` : ""}
${card
  ? html`<div class="gift-card"><p class="gift-to">${card.to}</p><p class="gift-note">${card.note}</p><p class="gift-amount">${card.amount}</p></div>`
  : ""}`,
  );
