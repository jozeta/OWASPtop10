// HTML for Nordvik Ops and the partner sites. Every interpolated value goes through the
// auto-escaping `html` tag. Light only, like every Nordvik-side page.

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

/** A whole page: `title`, a meta description, one stylesheet, a body class and the body. */
export function page(opts: { title: string; description: string; css: string; bodyClass: string; body: Safe }): string {
  return html`<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light">
<title>${opts.title}</title>
<meta name="description" content="${opts.description}">
<link rel="stylesheet" href="${opts.css}">
</head>
<body class="${opts.bodyClass}">
${opts.body}
</body>
</html>`.value;
}
