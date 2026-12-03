<?php
declare(strict_types=1);

// The Fjordstore NAS-2400's admin console (A06 shellshock-cgi), the same safe page in every mode. Its Status panel
// is drawn by /static/fjordstore.js from cgi-bin/status.cgi, the mode's Bash CGI, which Apache runs itself
// (zz-nordvik.conf): which Bash that script runs on is the lesson, and it is the mode file's shebang.

require_once __DIR__ . '/../../layout.php';
require_once __DIR__ . '/../../trace.php';

/** A console page: the vendor's own look, with frame.js and the presenter's origin as every target page has. */
function fjordstore_page(string $title, string $mainHtml, int $status = 200): Response
{
    $html = '<!doctype html>
<html lang="en" data-presenter-origin="' . nordvik_e(nordvik_presenter_origin()) . '">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>' . nordvik_e($title) . '</title>
<link rel="stylesheet" href="/static/fjordstore.css">
<script src="/static/frame.js" defer></script>
<script src="/static/fjordstore.js" defer></script>
</head>
<body>
<header class="fs-top"><span class="fs-brand"><span class="fs-mark" aria-hidden="true"></span>Fjordstore <span>NAS-2400</span></span><span class="fs-device">fjordstore-01 · Server room, Gothenburg</span></header>
<main class="fs-main">
' . $mainHtml . '
</main>
<footer class="fs-foot">Fjordstore OS · NAS-2400 · Administration</footer>
</body>
</html>
';
    return new Response($status, $html);
}

function fjordstore_status_page(): Response
{
    $main = '<h1>Administration</h1>
<p class="fs-muted">System status of this NAS, read when the page opens.</p>
<section class="fs-card" aria-labelledby="fs-status-h">
<h2 id="fs-status-h">Status</h2>
<pre class="fs-status" data-status="cgi-bin/status.cgi" aria-live="polite">Loading status…</pre>
</section>';
    return fjordstore_page('Fjordstore NAS-2400 · Administration', $main);
}

function fjordstore_not_found(): Response
{
    $main = '<h1>Not found</h1>
<p class="fs-muted">The console has no such page.</p>';
    return fjordstore_page('Not found · Fjordstore NAS-2400', $main, 404);
}

return static function (Request $req): Response {
    if ($req->method !== 'GET' && $req->method !== 'HEAD') {
        return fjordstore_not_found();
    }
    if ($req->path === 'status') {
        nordvik_trace($req->variant, $req->mode, 'note', 'nas: console opened');
        return fjordstore_status_page();
    }
    return fjordstore_not_found();
};
