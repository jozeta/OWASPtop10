<?php
declare(strict_types=1);

// The staff handbook's shared code: its address, its settings, the editor's sign-in and the page around
// every page. The intranet's look and trace come from the intranet server itself.

require_once '/var/www/src/layout.php';
require_once '/var/www/src/quiet.php';
require_once '/var/www/src/trace.php';
require_once '/var/www/src/sso.php';

const HANDBOOK_COOKIE = 'HANDBOOK';
const HANDBOOK_SESSIONS = '/tmp/handbook-sessions';

/**
 * The handbook's own address, with a trailing slash: the URL of the folder this file is in (Apache may serve
 * the site under any path), worked out from the page that is running.
 */
function handbook_base(): string
{
    $script = (string) ($_SERVER['SCRIPT_NAME'] ?? '');
    $file = realpath((string) ($_SERVER['SCRIPT_FILENAME'] ?? '')) ?: '';
    $inSite = substr($file, strlen(__DIR__) + 1);
    if (!str_starts_with($file, __DIR__ . '/') || !str_ends_with($script, '/' . $inSite)) {
        return '/';
    }
    return substr($script, 0, -strlen($inSite));
}

/** The intranet names this copy of the site by its address, /v/<variant>/<mode>/, in the trace. */
function handbook_trace(string $detail): void
{
    if (preg_match('#^/v/([a-z0-9-]{1,64})/(vulnerable|naive|fixed)/$#D', handbook_base(), $m) === 1) {
        nordvik_trace($m[1], $m[2], 'session', $detail);
    }
}

/** The settings: config.php sits beside the pages in a checkout, and one folder up when the pages are built into public/. */
function handbook_config(): array
{
    $dir = is_file(__DIR__ . '/config.php') ? __DIR__ : dirname(__DIR__);
    return require $dir . '/config.php';
}

/** Whether the editor's name and password are right (the same bcrypt work either way). */
function handbook_editor_ok(string $editor, string $secret): bool
{
    $config = handbook_config();
    $hash = is_string($config['admin_hash'] ?? null) && $config['admin_hash'] !== '' ? $config['admin_hash'] : NORDVIK_SSO_DUMMY_HASH;
    $secretOk = password_verify($secret, $hash);
    return hash_equals((string) ($config['admin_user'] ?? ''), $editor) && $secretOk;
}

/** Sets up the editor's session without starting it: a store of its own per copy, the cookie on the copy's path, HttpOnly, SameSite=Lax. */
function handbook_session(): void
{
    $copy = trim(preg_replace('/[^a-z0-9]+/', '-', handbook_base()) ?? '', '-');
    nordvik_sso_dir(HANDBOOK_SESSIONS);
    session_name(HANDBOOK_COOKIE);
    session_save_path(nordvik_sso_dir(HANDBOOK_SESSIONS . '/' . ($copy === '' ? 'site' : $copy)));
    session_set_cookie_params(['lifetime' => 0, 'path' => handbook_base(), 'httponly' => true, 'samesite' => 'Lax']);
    ini_set('session.use_strict_mode', '1');
    ini_set('session.gc_probability', '1');
    ini_set('session.gc_divisor', '100');
    ini_set('session.gc_maxlifetime', '3600');
}

/** The signed-in editor's name, resuming the session the cookie names if this copy's store has it. */
function handbook_editor(): ?string
{
    handbook_session();
    $id = $_COOKIE[HANDBOOK_COOKIE] ?? null;
    if (!is_string($id) || preg_match('/^[A-Za-z0-9,-]{22,256}$/D', $id) !== 1 || !is_file(session_save_path() . '/sess_' . $id)) {
        return null;
    }
    session_start();
    return is_string($_SESSION['editor'] ?? null) ? $_SESSION['editor'] : null;
}

function handbook_sign_in(string $editor): void
{
    if (session_status() !== PHP_SESSION_ACTIVE) {
        session_start();
    }
    // A new id at every sign-in: an id known before it is worth nothing after it.
    session_regenerate_id(true);
    $_SESSION['editor'] = $editor;
}

function handbook_sign_out(): void
{
    $_SESSION = [];
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_destroy();
    }
    setcookie(HANDBOOK_COOKIE, '', ['expires' => 1, 'path' => handbook_base(), 'httponly' => true, 'samesite' => 'Lax']);
}

/**
 * The handbook's own sidebar: the handbook's front page, and the page `$active` when it is another one, marked as
 * the open page. The handbook is a site of its own, so it has no intranet Directory; on the 404 (`$active` '') no
 * page is the open one.
 */
function handbook_sidebar(string $active, string $base): string
{
    $pages = NORDVIK_PAGES['Staff handbook'];
    $link = static function (string $path) use ($active, $base, $pages): string {
        $current = $path === $active ? ' aria-current="page"' : '';
        return '<li><a href="' . nordvik_e($base . $path) . '"' . $current . '>' . nordvik_e($pages[$path]) . '</a></li>';
    };
    $items = $link('index.php');
    if ($active !== 'index.php' && isset($pages[$active])) {
        $items .= $link($active);
    }
    return '<nav class="sidebar" aria-label="Staff handbook"><h2>Staff handbook</h2><ul>' . $items . '</ul></nav>';
}

/**
 * Sends a whole page: the intranet's look, with the handbook's page `$active` open in the sidebar. The top bar
 * names the signed-in editor, and nobody before a sign-in (the handbook is open to the whole office network).
 */
function handbook_page(string $title, string $active, string $mainHtml, ?string $editor = null, int $status = 200): void
{
    $base = handbook_base();
    http_response_code($status);
    header('Content-Type: text/html; charset=utf-8');
    if ($editor !== null) {
        echo nordvik_page($title, $active, $mainHtml, $base, ['username' => $editor, 'title' => 'Handbook editor'], 'admin/?signout', handbook_sidebar($active, $base));
        return;
    }
    echo nordvik_shell($title, $base, '', '<div class="layout">
' . handbook_sidebar($active, $base) . '
<main>
' . $mainHtml . '
</main>
</div>');
}
