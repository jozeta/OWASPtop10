import { html } from "../html.ts";
import type { SafeHtml } from "../html.ts";
import { APP_NAME } from "../catalog/labs.ts";

export interface LayoutOptions {
  /** R17: no nav and no footer (the presenter window needs the space); the skip link, main, the announce region and the module stay. */
  bare?: boolean;
}

export function layout(title: string, body: SafeHtml, version: string, options: LayoutOptions = {}): SafeHtml {
  const bare = options.bare === true;
  return html`<!doctype html>
<html lang="en" data-accent="fjord" data-accent-2="lingonberry">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title} · ${APP_NAME}</title>
<link rel="icon" href="/img/favicon.ico" sizes="32x32">
<link rel="icon" href="/img/nordvik-logo.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/img/apple-touch-icon.png">
<link rel="preload" href="/vendor/fonts/source-serif-4/SourceSerif4Variable-Roman.ttf.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/vendor/lada-glass/2.5.0/lada-glass.css">
<link rel="stylesheet" href="/css/app.css">
<script type="module" src="/js/presenter/client/main.js"></script>
</head>
<body class="lg${bare ? " lg-bare" : ""}">
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header">
<a class="brand" href="/"><span class="brand-mark" aria-hidden="true"></span><span class="brand-name">${APP_NAME}</span></a>
${bare ? "" : html`<nav class="site-nav" aria-label="Main"><a href="/">Labs</a><a href="/agenda">Agenda</a><a href="/chains">Chains</a><a href="/about">About</a><button type="button" class="nav-button toggle-button" data-projector-toggle aria-pressed="false" aria-keyshortcuts="P" data-keyshortcuts="P" title="Projector mode (P)">Projector</button></nav>`}
</header>
<main id="main" tabindex="-1">${body}</main>
${bare ? "" : html`<footer class="site-footer"><span>${APP_NAME} · v${version}</span><span>Nordvik is a made-up company. Its systems run only on this computer.</span></footer>`}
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
