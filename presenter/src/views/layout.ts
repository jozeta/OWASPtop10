import { html } from "../html.ts";
import type { SafeHtml } from "../html.ts";

export function layout(title: string, body: SafeHtml, version: string): SafeHtml {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title} · OWASP Top 10 lab</title>
<link rel="stylesheet" href="/vendor/lada-glass/2.5.0/lada-glass.css">
<link rel="stylesheet" href="/css/app.css">
<script type="module" src="/js/main.js"></script>
</head>
<body>
<div class="banner" role="note">Intentionally vulnerable · runs in local containers only</div>
<header class="site-header">
<a class="brand" href="/">OWASP Top 10 lab</a>
<nav aria-label="Main"><a href="/">Categories</a> <a href="/about">About</a></nav>
</header>
<main id="main">${body}</main>
<footer class="site-footer">OWASP Top 10 (2021) lab · v${version}</footer>
</body>
</html>
`;
}

export function notFoundView(): SafeHtml {
  return html`<section class="page">
<h1>Not found</h1>
<p>There is nothing at this address. <a href="/">Back to the categories</a>.</p>
</section>`;
}
