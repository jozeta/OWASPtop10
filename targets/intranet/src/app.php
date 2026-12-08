<?php
declare(strict_types=1);

// The intranet's router: `/` is the staff directory, `/v/<variant>/<mode>/<path>` a lesson's mode.

require_once __DIR__ . '/layout.php';
require_once __DIR__ . '/quiet.php';
require_once __DIR__ . '/trace.php';
require_once __DIR__ . '/sso.php';
require_once __DIR__ . '/ops-log.php';

const NORDVIK_MODES = ['vulnerable', 'naive', 'fixed'];

/** One request, as a mode's handler sees it. `$path` is the part after the mode's base, decoded. */
final class Request
{
    public function __construct(
        public string $variant,
        public string $mode,
        public string $path,
        public string $method,
        /** @var array<string, mixed> */
        public array $query,
        /** @var array<string, mixed> */
        public array $form,
    ) {
    }

    /** The mode's base path, with a trailing slash: `/v/<variant>/<mode>/`. */
    public function base(): string
    {
        return '/v/' . $this->variant . '/' . $this->mode . '/';
    }
}

final class Response
{
    public function __construct(
        public int $status,
        public string $body,
        /** @var array<string, string> */
        public array $headers = ['Content-Type' => 'text/html; charset=utf-8'],
    ) {
    }
}

/** The staff directory, under `$base` (with `$staff`, signed in to an SSO lesson as that account). */
function nordvik_directory(string $base, ?array $staff = null): Response
{
    $people = '';
    foreach (require '/var/www/data/employees.php' as $p) {
        $people .= '<li><span class="person">' . nordvik_e($p['name']) . '</span><span class="ext" title="Extension">' . nordvik_e($p['ext']) . '</span>'
            . '<span class="role">' . nordvik_e($p['title']) . ', ' . nordvik_e($p['department']) . '</span></li>';
    }
    $main = '<h1>Staff directory</h1>
<p class="muted">Dial an extension from any office phone.</p>
<ul class="people">' . $people . '</ul>';
    return new Response(200, nordvik_page('Directory', '', $main, $base, $staff));
}

function nordvik_not_found(string $base, ?array $staff = null): Response
{
    $main = '<h1>Page not found</h1>
<p>This page doesn\'t exist on the intranet.</p>
<p><a href="' . nordvik_e($base) . '">Back to the directory</a></p>';
    return new Response(404, nordvik_page('Page not found', '', $main, $base, $staff));
}

/** @return array<string, array<string, string>> variant => mode => mode file */
function nordvik_variants(): array
{
    static $variants = null;
    return $variants ??= require __DIR__ . '/variants.php';
}

function nordvik_server_error(string $base): Response
{
    $main = '<h1>Something went wrong</h1>
<p>The intranet could not show this page.</p>
<p><a href="' . nordvik_e($base) . '">Back to the directory</a></p>';
    return new Response(500, nordvik_page('Error', '', $main, $base));
}

/** The handler a mode file returns, or null when the file returns anything but a Closure. */
function nordvik_handler(string $file): ?Closure
{
    $handler = require $file;
    return $handler instanceof Closure ? $handler : null;
}

/** @param array<string, array<string, string>>|null $variants the registry (null: variants.php) */
function nordvik_route(string $uri, string $method, ?array $variants = null): Response
{
    $path = parse_url($uri, PHP_URL_PATH);
    $queryString = parse_url($uri, PHP_URL_QUERY);
    if (!is_string($path)) {
        return nordvik_not_found('/');
    }
    if ($path === '/') {
        return nordvik_directory('/');
    }
    if (preg_match('#^/v/([a-z0-9-]{1,64})/(vulnerable|naive|fixed)(?:/(.*))?$#', $path, $m) !== 1) {
        return nordvik_not_found('/');
    }
    [, $variant, $mode] = $m;
    $file = ($variants ?? nordvik_variants())[$variant][$mode] ?? null;
    if ($file === null) {
        return nordvik_not_found('/');
    }
    $base = '/v/' . $variant . '/' . $mode . '/';
    $rest = rawurldecode($m[3] ?? '');
    // The directory is the same safe page in every mode, so the sidebar's first link always works;
    // in an SSO lesson it is behind the sign-in, so the mode answers there too.
    if ($rest === '' && !in_array($variant, NORDVIK_SSO_VARIANTS, true)) {
        return nordvik_directory($base);
    }
    $query = [];
    if (is_string($queryString)) {
        parse_str($queryString, $query);
    }
    $form = $method === 'POST' ? $_POST : [];
    $handler = nordvik_handler($file);
    if ($handler === null) {
        return nordvik_server_error($base);
    }
    // An error in a handler is the plain error page, never PHP's own output.
    try {
        return $handler(new Request($variant, $mode, $rest, $method, $query, $form));
    } catch (\Throwable) {
        return nordvik_server_error($base);
    }
}
