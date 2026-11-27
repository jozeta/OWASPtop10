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

export function layout(title: string, body: Safe): string {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title} - Nordvik</title>
<link rel="stylesheet" href="/static/nordvik.css">
</head>
<body>
<header><a class="brand" href="/">Nordvik</a><span>Nordic home goods</span></header>
<main>${body}</main>
</body>
</html>`.value;
}

export interface Product {
  name: string;
  price_sek: number;
  description: string;
}

export const homePage = (products: Product[]): string =>
  layout(
    "Shop",
    html`<h1>Nordic home goods</h1>
<div class="grid">${products.map((p) => html`<article class="card"><h2>${p.name}</h2><p>${p.description}</p><span class="price">${p.price_sek} SEK</span></article>`)}</div>`,
  );

export const loginPage = (message?: { text: string; ok: boolean }): string =>
  layout(
    "Sign in",
    html`<h1>Sign in</h1>
${message ? html`<p class="msg ${message.ok ? "ok" : "err"}" role="status">${message.text}</p>` : ""}
<form method="post" action="login">
<label>Username<input name="username" autocomplete="username" required></label>
<label>Password<input name="password" type="password" autocomplete="current-password" required></label>
<button type="submit">Sign in</button>
</form>`,
  );
