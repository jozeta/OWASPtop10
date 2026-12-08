<?php
declare(strict_types=1);

// Nordvik Ops · Logs on the intranet (A09 R2, R3): the same store and page as packages/ops-log, over files.
// Each scope (`<variant>/<mode>`, only the intranet's A09 lessons) has /tmp/ops/log/<variant>-<mode>.log and
// /tmp/ops/alerts/<variant>-<mode>.log, appended under flock and trimmed on append to the last 500 lines and 256 KiB.
// The files are 0644 and owned by www-data, the user Apache and every command it runs share (lesson 5's flaw).
// Lab plumbing, the same in every mode: nordvik_ops_line formats, escapes and bounds a line; only lesson 3's mode
// files write their own line (nordvik_ops_append_raw), because the injection is their flaw, and even that keeps the
// bounds. Every logged value is untrusted, so the page escapes it all with nordvik_e.

require_once __DIR__ . '/layout.php';

const NORDVIK_OPS_DIR = '/tmp/ops';
/** The intranet's A09 lessons: their three modes are the only scopes. */
const NORDVIK_OPS_VARIANTS = ['log-injection', 'brute-force-no-alert', 'logs-deleted-after-rce'];
/** A line is at most this many bytes, cut on a UTF-8 boundary and ending in `…` when longer (LINE_MAX). */
const NORDVIK_OPS_LINE_MAX = 2048;
const NORDVIK_OPS_MAX_LINES = 500;
const NORDVIK_OPS_MAX_BYTES = 262144;
const NORDVIK_OPS_MAX_ALERTS = 50;
/** Lines the viewer shows: the scope's last ones, oldest first. */
const NORDVIK_OPS_VIEW_LINES = 30;
const NORDVIK_OPS_ELLIPSIS = "\u{2026}";

/** The scope, refused (InvalidArgumentException) unless it is one of the intranet's A09 lesson modes. */
function nordvik_ops_checked(string $scope): string
{
    if (preg_match('#^([a-z0-9-]{1,64})/(vulnerable|naive|fixed)$#D', $scope, $m) !== 1 || !in_array($m[1], NORDVIK_OPS_VARIANTS, true)) {
        throw new InvalidArgumentException('not an ops scope: ' . $scope);
    }
    return $scope;
}

/** A request's scope, `<variant>/<mode>`. */
function nordvik_ops_scope(Request $req): string
{
    return nordvik_ops_checked($req->variant . '/' . $req->mode);
}

/** The scope's file of one kind (`log`, `alerts`, `backup`), its folder made on first use. */
function nordvik_ops_file(string $kind, string $scope): string
{
    $name = str_replace('/', '-', nordvik_ops_checked($scope)) . '.log';
    $dir = NORDVIK_OPS_DIR . '/' . $kind;
    if (!is_dir($dir) && !@mkdir($dir, 0755, true) && !is_dir($dir)) {
        throw new RuntimeException('no folder ' . $dir);
    }
    return $dir . '/' . $name;
}

/**
 * Control characters written as text: `\n` and `\r` as those two characters, every other C0 and C1 control, DEL,
 * U+2028 and U+2029 as `\uXXXX`. Invalid UTF-8 becomes `?` first, so nothing slips past the pattern.
 */
function nordvik_ops_escape(string $s): string
{
    return (string) preg_replace_callback(
        '/[\x{0}-\x{1F}\x{7F}-\x{9F}\x{2028}\x{2029}]/u',
        static fn (array $m): string => match ($m[0]) {
            "\n" => '\n',
            "\r" => '\r',
            default => sprintf('\u%04x', mb_ord($m[0], 'UTF-8')),
        },
        mb_scrub($s, 'UTF-8'),
    );
}

/** `$s` cut to at most LINE_MAX bytes on a UTF-8 boundary, ending in `…` when it was cut. */
function nordvik_ops_bound(string $s): string
{
    $s = mb_scrub($s, 'UTF-8');
    if (strlen($s) <= NORDVIK_OPS_LINE_MAX) {
        return $s;
    }
    return mb_strcut($s, 0, NORDVIK_OPS_LINE_MAX - strlen(NORDVIK_OPS_ELLIPSIS), 'UTF-8') . NORDVIK_OPS_ELLIPSIS;
}

/** One line: `<ISO-8601 UTC, seconds, Z> <LEVEL> intranet: <component>: <message>`, escaped and bounded. */
function nordvik_ops_line(string $level, string $component, string $message): string
{
    if ($level !== 'INFO' && $level !== 'WARN') {
        throw new InvalidArgumentException('not a level: ' . $level);
    }
    return nordvik_ops_bound(nordvik_ops_escape(gmdate('Y-m-d\TH:i:s\Z') . ' ' . $level . ' intranet: ' . $component . ': ' . $message));
}

/**
 * Runs `$edit` over the file's lines under an exclusive lock and writes back what it returns, trimmed to the last
 * `$maxLines` lines and NORDVIK_OPS_MAX_BYTES. A line is what ends in "\n" (a lone "\r" is inside a line, as for
 * file()). Returns the number of lines kept.
 *
 * @param Closure(list<string>): list<string> $edit
 */
function nordvik_ops_rewrite(string $file, int $maxLines, Closure $edit): int
{
    $handle = fopen($file, 'c+');
    if ($handle === false) {
        throw new RuntimeException('cannot open ' . $file);
    }
    try {
        flock($handle, LOCK_EX);
        $text = stream_get_contents($handle);
        $lines = $text === false || $text === '' ? [] : explode("\n", rtrim($text, "\n"));
        $lines = array_slice($edit($lines), -$maxLines);
        $bytes = array_sum(array_map(static fn (string $l): int => strlen($l) + 1, $lines));
        while ($lines !== [] && $bytes > NORDVIK_OPS_MAX_BYTES) {
            $bytes -= strlen((string) array_shift($lines)) + 1;
        }
        ftruncate($handle, 0);
        rewind($handle);
        fwrite($handle, $lines === [] ? '' : implode("\n", $lines) . "\n");
        fflush($handle);
        @chmod($file, 0644);
        return count($lines);
    } finally {
        flock($handle, LOCK_UN);
        fclose($handle);
    }
}

/** The file's lines under a shared lock, or [] when it doesn't exist. */
function nordvik_ops_read(string $file): array
{
    if (!is_file($file)) {
        return [];
    }
    $handle = fopen($file, 'r');
    if ($handle === false) {
        return [];
    }
    try {
        flock($handle, LOCK_SH);
        $text = stream_get_contents($handle);
    } finally {
        flock($handle, LOCK_UN);
        fclose($handle);
    }
    return $text === false || $text === '' ? [] : explode("\n", rtrim($text, "\n"));
}

/**
 * Appends a line as it is, but bounded: no escaping, so a line break in it starts a line of its own. Only lesson 3's
 * mode files call it (their flaw); LINE_MAX, the trim and the lock still apply. Returns the local line count.
 */
function nordvik_ops_append_raw(string $scope, string $line): int
{
    $bounded = nordvik_ops_bound($line);
    return nordvik_ops_rewrite(nordvik_ops_file('log', $scope), NORDVIK_OPS_MAX_LINES, static function (array $lines) use ($bounded): array {
        $lines[] = $bounded;
        return $lines;
    });
}

/** Appends a line (normally nordvik_ops_line's), its control characters escaped again. Returns the local line count after the write. */
function nordvik_ops_append(string $scope, string $line): int
{
    return nordvik_ops_append_raw($scope, nordvik_ops_escape($line));
}

/** Adds an alert to the scope (the last 50 are kept); its title and detail are escaped and bounded like a line. */
function nordvik_ops_alert(string $scope, string $title, string $detail): void
{
    $alert = json_encode(
        ['time' => gmdate('H:i:s'), 'title' => nordvik_ops_bound(nordvik_ops_escape($title)), 'detail' => nordvik_ops_bound(nordvik_ops_escape($detail))],
        JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE,
    );
    nordvik_ops_rewrite(nordvik_ops_file('alerts', $scope), NORDVIK_OPS_MAX_ALERTS, static function (array $lines) use ($alert): array {
        $lines[] = $alert;
        return $lines;
    });
}

/**
 * What the viewer shows for a scope: ['lines' => the last VIEW_LINES lines, oldest first, 'alerts' => list of
 * ['time', 'title', 'detail']]. A view may add 'notice' (Task 7's backup copy).
 *
 * @return array{lines: list<string>, alerts: list<array{time: string, title: string, detail: string}>}
 */
function nordvik_ops_view(string $scope): array
{
    $lines = array_slice(nordvik_ops_read(nordvik_ops_file('log', $scope)), -NORDVIK_OPS_VIEW_LINES);
    $alerts = [];
    foreach (nordvik_ops_read(nordvik_ops_file('alerts', $scope)) as $json) {
        $a = json_decode($json, true);
        if (is_array($a) && is_string($a['time'] ?? null) && is_string($a['title'] ?? null) && is_string($a['detail'] ?? null)) {
            $alerts[] = ['time' => $a['time'], 'title' => $a['title'], 'detail' => $a['detail']];
        }
    }
    return ['lines' => array_values($lines), 'alerts' => $alerts];
}

/** The viewer page (R2's markup, the same as packages/ops-log's opsLogPage), never cached. */
function nordvik_ops_page(Request $req, array $view, string $source): Response
{
    $lines = $view['lines'] ?? [];
    $alerts = $view['alerts'] ?? [];
    $notice = $view['notice'] ?? null;
    $alertsHtml = '<p class="ops-empty">No alerts.</p>';
    if ($alerts !== []) {
        $items = '';
        foreach ($alerts as $a) {
            $items .= '<li class="ops-alert"><time>' . nordvik_e($a['time']) . '</time> <strong>' . nordvik_e($a['title']) . '</strong> <span>' . nordvik_e($a['detail']) . '</span></li>';
        }
        $alertsHtml = '<ul class="ops-alerts">' . $items . '</ul>';
    }
    $logHtml = $lines === []
        ? '<div class="ops-scroll"><pre class="ops-lines ops-empty">No log entries.</pre></div>'
        : '<div class="ops-scroll"><pre class="ops-lines">' . nordvik_e(implode("\n", $lines)) . '</pre></div>';
    $noticeHtml = is_string($notice) ? '<p class="ops-notice" role="status">' . nordvik_e($notice) . "</p>\n" : '';
    $body = '<!doctype html>
<html lang="en" data-presenter-origin="' . nordvik_e(nordvik_presenter_origin()) . '">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Logs · Nordvik Ops</title>
<link rel="stylesheet" href="/static/ops/ops.css">
<script src="/static/frame.js" defer></script>
</head>
<body class="ops">
<header class="ops-top"><span class="ops-brand">Nordvik Ops · Logs</span><span class="ops-source">' . nordvik_e($source) . '</span><a class="ops-refresh" href="logs">Refresh</a></header>
<main class="ops-main">
' . $noticeHtml . '<section class="ops-panel" aria-labelledby="ops-alerts-title"><h2 id="ops-alerts-title">Alerts</h2>' . $alertsHtml . '</section>
<section class="ops-panel" aria-labelledby="ops-log-title"><h2 id="ops-log-title">Log</h2>' . $logHtml . '</section>
</main>
</body>
</html>
';
    return new Response(200, $body, ['Content-Type' => 'text/html; charset=utf-8', 'Cache-Control' => 'no-store']);
}

/**
 * A mode's handler with the viewer in front: `ops/logs` answers with the page of `$view($req)` (GET only), anything
 * else goes to `$next`. The viewer's own requests are never logged.
 *
 * @param Closure(Request): array $view
 * @param Closure(Request): Response $next
 */
function nordvik_ops_routes(Closure $view, Closure $next): Closure
{
    return static function (Request $req) use ($view, $next): Response {
        if ($req->path !== 'ops/logs') {
            return $next($req);
        }
        if ($req->method !== 'GET' && $req->method !== 'HEAD') {
            return new Response(405, 'Method not allowed', ['Content-Type' => 'text/plain; charset=utf-8', 'Allow' => 'GET']);
        }
        return nordvik_ops_page($req, $view($req), 'intranet');
    };
}
