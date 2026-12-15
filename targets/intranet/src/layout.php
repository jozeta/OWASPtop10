<?php
declare(strict_types=1);

// The staff intranet's look: the top bar, the sidebar and the page around a mode's content.

/** The one escaping helper: every value that goes into HTML passes through it. */
function nordvik_e(string $s): string
{
    return htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

/**
 * The intranet's pages, by path under a base: section => [path => label]. The sidebar shows the
 * Directory, and of these only the page that is open (a lesson's mode mounts one feature page).
 */
const NORDVIK_PAGES = [
    'IT' => ['it/network' => 'Network check', 'it/logs' => 'Log viewer', 'it/runbooks' => 'Runbooks', 'deploy' => 'Deploy', 'it/assistant' => 'Handbook assistant', 'it/code' => 'Code', 'it/pipelines' => 'Pipelines', 'it/status' => 'Service status'],
    'Finance' => ['finance/archive' => 'Invoice archive', 'finance/calculator' => 'Quick calculator', 'finance/import' => 'Supplier e-invoices'],
    'Marketing' => ['marketing/letters' => 'Letter templates'],
    'HR' => ['hr/policies' => 'Policies'],
    'Staff handbook' => ['index.php' => 'Handbook', 'travel.php' => 'Travel policy', 'admin/' => 'Handbook admin'],
];

/** The presenter's origin: pages tell it their address (frame.js) so its address bar shows the real URL. */
function nordvik_presenter_origin(): string
{
    $origin = getenv('PRESENTER_ORIGIN');
    return $origin === false || $origin === '' ? 'http://127.0.0.1:8080' : $origin;
}

/** The signed-in employee: ['username', 'name', 'title']. */
function nordvik_staff(): array
{
    static $staff = null;
    return $staff ??= require '/var/www/data/staff-session.php';
}

function nordvik_sidebar(string $active, string $base): string
{
    $link = static function (string $path, string $label) use ($active, $base): string {
        $current = $path === $active ? ' aria-current="page"' : '';
        return '<li><a href="' . nordvik_e($base . $path) . '"' . $current . '>' . nordvik_e($label) . '</a></li>';
    };
    $html = '<nav class="sidebar" aria-label="Intranet"><ul>' . $link('', 'Directory') . '</ul>';
    foreach (NORDVIK_PAGES as $section => $pages) {
        if (isset($pages[$active])) {
            $html .= '<h2>' . nordvik_e($section) . '</h2><ul>' . $link($active, $pages[$active]) . '</ul>';
        }
    }
    return $html . '</nav>';
}

/**
 * A whole page. `$active` is the open page's path under `$base` ('' for the directory); `$base` is
 * `/` for the plain intranet or `/v/<variant>/<mode>/` inside a lesson. `$mainHtml` is already escaped.
 * With `$staff` (the signed-in account of an SSO lesson) the top bar shows that account and Sign out;
 * without it, the plain intranet's implicit staff (staff-session.php). `$signOut` is where Sign out posts, under `$base`.
 * `$sidebarHtml` replaces the intranet's sidebar (a site of its own, such as the staff handbook, has its own).
 * `$headHtml` and `$scriptNonce` are nordvik_shell's (a page under its own strict CSP).
 */
function nordvik_page(string $title, string $active, string $mainHtml, string $base, ?array $staff = null, string $signOut = 'sso/logout', ?string $sidebarHtml = null, string $headHtml = '', ?string $scriptNonce = null): string
{
    $who = $staff ?? nordvik_staff();
    $top = '<span class="who">Signed in as <strong>' . nordvik_e($who['username']) . '</strong> · ' . nordvik_e($who['title']) . '</span>';
    if ($staff !== null) {
        $top .= '<form class="signout" method="post" action="' . nordvik_e($base . $signOut) . '" autocomplete="off"><button type="submit">Sign out</button></form>';
    }
    return nordvik_shell($title, $base, $top, '<div class="layout">
' . ($sidebarHtml ?? nordvik_sidebar($active, $base)) . '
<main>
' . $mainHtml . '
</main>
</div>', $headHtml, $scriptNonce);
}

/**
 * The document around a page: the head, the top bar (the brand, then `$topHtml`), then `$bodyHtml`. All three are
 * already escaped; `$headHtml` goes at the end of the head. With `$scriptNonce`, frame.js carries that nonce (a page
 * whose CSP allows only nonced script, such as Service status).
 */
function nordvik_shell(string $title, string $base, string $topHtml, string $bodyHtml, string $headHtml = '', ?string $scriptNonce = null): string
{
    $nonce = $scriptNonce === null ? '' : ' nonce="' . nordvik_e($scriptNonce) . '"';
    return '<!doctype html>
<html lang="en" data-presenter-origin="' . nordvik_e(nordvik_presenter_origin()) . '">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>' . nordvik_e($title) . ' · Nordvik intranet</title>
<link rel="stylesheet" href="/nordvik.css">
<script src="/static/frame.js"' . $nonce . ' defer></script>
' . $headHtml . '</head>
<body>
<header class="top"><a class="brand" href="' . nordvik_e($base) . '">Nordvik intranet</a>' . $topHtml . '</header>
' . $bodyHtml . '
</body>
</html>
';
}
