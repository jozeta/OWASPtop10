// Server-rendered views. Every interpolated value goes through the auto-escaping `html` tag.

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
<header><a class="brand" href="/">Nordvik</a><span>Customer portal</span></header>
<main>${body}</main>
</body>
</html>`.value;
}

export const homePage = (customerCount: number): string =>
  layout(
    "Customer portal",
    html`<h1>Nordvik · Customer portal</h1>
<p>View your invoices and order history. ${customerCount} customers use this portal.</p>
<form method="post" action="/login" autocomplete="off">
<label>Username<input name="username" autocomplete="off" autocapitalize="none" spellcheck="false" data-1p-ignore data-bwignore data-lpignore="true" data-form-type="other" disabled></label>
<label>Password<input name="password" type="text" class="masked" autocomplete="off" autocapitalize="none" spellcheck="false" data-1p-ignore data-bwignore data-lpignore="true" data-form-type="other" disabled></label>
<button type="submit" disabled>Sign in</button>
</form>
<p class="msg" role="status">Sign-in opens soon. Invoices are not available yet.</p>`,
  );
