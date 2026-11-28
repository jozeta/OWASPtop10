import { html } from "../html.ts";
import type { SafeHtml } from "../html.ts";

export function layout(title: string, body: SafeHtml, version: string): SafeHtml {
  return html`<!doctype html>
<html lang="en" data-accent="fjord" data-accent-2="lingonberry">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title} · OWASP Top 10 lab</title>
<link rel="icon" href="/img/nordvik-logo.svg" type="image/svg+xml">
<link rel="preload" href="/vendor/fonts/source-serif-4/SourceSerif4Variable-Roman.ttf.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/vendor/lada-glass/2.5.0/lada-glass.css">
<link rel="stylesheet" href="/css/app.css">
<script type="module" src="/js/presenter/client/main.js"></script>
</head>
<body class="lg">
<a class="skip-link" href="#main">Skip to content</a>
<section class="banner" aria-label="Warning"><span class="banner-dot" aria-hidden="true"></span>Intentionally vulnerable · runs in local containers only</section>
<header class="site-header">
<a class="brand" href="/"><span class="brand-mark" aria-hidden="true"></span><span class="brand-name">OWASP Top 10 lab</span><span class="brand-sub">2021 edition</span></a>
<nav class="site-nav" aria-label="Main"><a href="/">Categories</a><a href="/about">About</a><button type="button" class="nav-button toggle-button" data-projector-toggle aria-pressed="false" aria-keyshortcuts="P" data-keyshortcuts="P" title="Projector mode (P)">Projector</button></nav>
</header>
<main id="main" tabindex="-1">${body}</main>
<footer class="site-footer"><span>OWASP Top 10 (2021) lab · v${version}</span><span>Nordvik is a made-up company. Its systems run only on this computer.</span></footer>
<p class="lg-sr-only" role="status" data-announce></p>
</body>
</html>
`;
}

export function notFoundView(): SafeHtml {
  return html`<section class="page page-narrow">
<h1>Not found</h1>
<p>There is nothing at this address. <a href="/">Back to the categories</a>.</p>
</section>`;
}
