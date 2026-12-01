<?php
declare(strict_types=1);

// Fjordprint Print Manager 4.2, the print server's web console (A05 default-credentials): its pages, its
// sessions and the print queue. Ordinary, safe code: which accounts exist, and how each one's password is
// checked, is the mode file's list (vulnerable.php, naive.php, fixed.php), and that list is the lesson.

require_once __DIR__ . '/../../layout.php';
require_once __DIR__ . '/../../quiet.php';
require_once __DIR__ . '/../../trace.php';
require_once __DIR__ . '/../../sso.php';

const FJORDPRINT_COOKIE = 'FJORDPRINT';
const FJORDPRINT_SESSIONS = '/tmp/fjordprint-sessions';
/** The only form fields the sign-in reads. */
const FJORDPRINT_FIELDS = ['account', 'secret'];
const FJORDPRINT_REFUSED = 'Wrong account name or password.';
/** What each account the console knows may be: the vendor's two built-ins, and the named accounts setup creates. */
const FJORDPRINT_ROLES = ['admin' => 'Administrator', 'service' => 'Service technician', 'henrik.dahl' => 'Administrator'];
/** An unknown account is checked against this (bcrypt, cost 10, of a random value), so it costs as much as a known one. */
const FJORDPRINT_DUMMY_HASH = NORDVIK_SSO_DUMMY_HASH;

/** The print jobs held on the server: id => [document, department, pages, the first page's lines]. */
const FJORDPRINT_JOBS = [
    1041 => ['Board minutes 2021-11', 'Management', 6, ['Nordvik AB · Board minutes, November 2021', 'Present: Ingrid Sandberg (chair), Gustav Eklund, Viktor Strand', '1. The Q3 accounts were approved.', '2. The Uppsala warehouse lease: Oskar Persson to negotiate.']],
    1042 => ['Payslips November 2021', 'HR', 38, ['Nordvik AB · Payslip November 2021', 'Ingrid Sandberg · Chief executive officer · 98 500 SEK', 'Gustav Eklund · Head of finance · 71 200 SEK', 'Maja Lindqvist · Accountant · 43 900 SEK']],
    1043 => ['Supplier invoice FG-2021-1188', 'Finance', 2, ['Fjällgear AB · Invoice FG-2021-1188', 'Billed to Nordvik AB, Gothenburg', '40 × Wool blanket, grey · 12 450 SEK', 'Due 2021-12-15']],
];

/** A vendor default: the password the product ships with, compared as it is. */
function factory(string $secret): array
{
    return ['kind' => 'factory', 'secret' => $secret];
}

/** A password someone chose at setup, kept as its bcrypt hash. */
function chosen(string $bcryptHash): array
{
    return ['kind' => 'chosen', 'hash' => $bcryptHash];
}

/** Whether `$secret` passes an account's check (an unknown account does the same bcrypt work and fails). */
function fjordprint_check(?array $check, string $secret): bool
{
    if (($check['kind'] ?? null) === 'factory' && is_string($check['secret'] ?? null)) {
        // A factory account costs the same bcrypt work as the rest, so timing tells no account kind apart.
        password_verify($secret, FJORDPRINT_DUMMY_HASH);
        return hash_equals($check['secret'], $secret);
    }
    $ok = password_verify($secret, is_string($check['hash'] ?? null) ? $check['hash'] : FJORDPRINT_DUMMY_HASH);
    return $check !== null && $ok;
}

/**
 * Sets up the mode's session without starting it: the cookie FJORDPRINT, a store of its own per variant and
 * mode, on the mode's path, HttpOnly and SameSite=Lax; only ids this server issued are accepted.
 */
function fjordprint_session(Request $req): void
{
    nordvik_sso_dir(FJORDPRINT_SESSIONS);
    session_name(FJORDPRINT_COOKIE);
    session_save_path(nordvik_sso_dir(FJORDPRINT_SESSIONS . '/' . $req->variant . '-' . $req->mode));
    session_set_cookie_params(['lifetime' => 0, 'path' => $req->base(), 'httponly' => true, 'samesite' => 'Lax']);
    ini_set('session.use_strict_mode', '1');
    ini_set('session.gc_probability', '1');
    ini_set('session.gc_divisor', '100');
    ini_set('session.gc_maxlifetime', '3600');
}

/** Resumes the session the cookie names, if this mode's store has it; pages before a sign-in store nothing. */
function fjordprint_resume(Request $req): bool
{
    fjordprint_session($req);
    $id = $_COOKIE[FJORDPRINT_COOKIE] ?? null;
    // D: `$` is the very end, not "before a final line break".
    if (!is_string($id) || preg_match('/^[A-Za-z0-9,-]{22,256}$/D', $id) !== 1 || !is_file(session_save_path() . '/sess_' . $id)) {
        return false;
    }
    session_start();
    return true;
}

function fjordprint_end(Request $req): void
{
    $_SESSION = [];
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_destroy();
    }
    setcookie(FJORDPRINT_COOKIE, '', ['expires' => 1, 'path' => $req->base(), 'httponly' => true, 'samesite' => 'Lax']);
}

/** A Fjordprint page: its own shell (the vendor's look), with frame.js and the presenter's origin as every target page has. */
function fjordprint_page(Request $req, string $title, string $mainHtml, ?array $user = null, int $status = 200): Response
{
    $who = '';
    if ($user !== null) {
        $who = '<span class="fp-who">Signed in as <strong>' . nordvik_e($user['account']) . '</strong> (' . nordvik_e($user['role']) . ')</span>'
            . '<form class="fp-signout" method="post" action="' . nordvik_e($req->base() . 'logout') . '" autocomplete="off"><button type="submit">Sign out</button></form>';
    }
    $html = '<!doctype html>
<html lang="en" data-presenter-origin="' . nordvik_e(nordvik_presenter_origin()) . '">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>' . nordvik_e($title) . ' · Fjordprint Print Manager</title>
<link rel="stylesheet" href="/static/fjordprint.css">
<script src="/static/frame.js" defer></script>
</head>
<body>
<header class="fp-top"><a class="fp-brand" href="' . nordvik_e($req->base() . ($user === null ? 'login' : 'queue')) . '"><span class="fp-mark" aria-hidden="true"></span>Fjordprint <span>Print Manager</span></a><span class="fp-device">PRN-01 · Nordvik, Gothenburg</span>' . $who . '</header>
<main class="fp-main">
' . $mainHtml . '
</main>
<footer class="fp-foot">Fjordprint Print Manager 4.2 · <a href="' . nordvik_e($req->base() . 'docs/admin-guide') . '">Administrator\'s guide</a></footer>
</body>
</html>
';
    return new Response($status, $html);
}

/** The sign-in form (on the sign-in page, and beside the guide), with the refusal above it when there is one. */
function fjordprint_form(Request $req, ?string $message): string
{
    $alert = $message === null ? '' : '<p class="alert" role="alert">' . nordvik_e($message) . '</p>';
    return $alert . '<form class="fp-signin" method="post" action="' . nordvik_e($req->base() . 'login') . '" autocomplete="off">
<label>Account <input name="account" type="text" required maxlength="64" ' . NORDVIK_QUIET . '></label>
<label>Password <input name="secret" type="text" class="masked" required maxlength="128" ' . NORDVIK_QUIET . '></label>
<button type="submit">Sign in</button>
</form>';
}

function fjordprint_login_page(Request $req, ?string $message = null): Response
{
    $main = '<section class="fp-card fp-login">
<h1>Sign in</h1>
<p class="fp-muted">Print Manager administration for this print server.</p>
' . fjordprint_form($req, $message) . '
</section>';
    return fjordprint_page($req, 'Sign in', $main);
}

function fjordprint_guide_page(Request $req): Response
{
    $main = '<div class="fp-guide">
<article class="fp-doc">
<h1>Administrator\'s guide</h1>
<p class="fp-muted">Print Manager 4.2 · Chapter 2, First sign-in</p>
<h2 id="default-accounts">Default accounts</h2>
<table class="fp-table">
<thead><tr><th>Account</th><th>Password</th><th>Role</th></tr></thead>
<tbody>
<tr><td><code>admin</code></td><td><code>admin</code></td><td>Administrator</td></tr>
<tr><td><code>service</code></td><td><code>fjordprint</code></td><td>Service technician, for your Fjordprint partner</td></tr>
</tbody>
</table>
<p class="fp-note">Change these passwords during setup.</p>
</article>
<aside class="fp-card fp-side">
<h2>Sign in</h2>
' . fjordprint_form($req, null) . '
</aside>
</div>';
    return fjordprint_page($req, 'Administrator\'s guide', $main);
}

function fjordprint_queue_page(Request $req, array $user): Response
{
    $rows = '';
    foreach (FJORDPRINT_JOBS as $id => [$document, $department, $pages]) {
        $rows .= '<li><a href="jobs/' . $id . '">' . $id . '</a><span>' . nordvik_e($document . ' · ' . $department . ' · ' . $pages . ' pages') . '</span><span class="fp-status">Held</span></li>';
    }
    $main = '<h1>Print queue</h1>
<p class="fp-muted">Jobs held for release at the printer. Open a job to preview it.</p>
<ol class="fp-jobs">' . $rows . '</ol>';
    return fjordprint_page($req, 'Print queue', $main, $user);
}

function fjordprint_job_page(Request $req, array $user, int $id): Response
{
    [$document, $department, $pages, $lines] = FJORDPRINT_JOBS[$id];
    $first = array_shift($lines);
    $items = '';
    foreach ($lines as $line) {
        $items .= '<li>' . nordvik_e($line) . '</li>';
    }
    $main = '<p class="fp-crumb"><a href="../queue">Print queue</a> › Job ' . $id . '</p>
<h1>' . nordvik_e($document) . '</h1>
<p class="fp-muted">' . nordvik_e($department . ' · ' . $pages . ' pages · held for release') . '</p>
<figure class="fp-paper"><figcaption>Page 1 of ' . $pages . '</figcaption>
<p class="fp-paper-head">' . nordvik_e($first) . '</p>
<ul>' . $items . '</ul>
</figure>';
    return fjordprint_page($req, 'Job ' . $id, $main, $user);
}

function fjordprint_not_found(Request $req, ?array $user): Response
{
    $main = '<h1>Not found</h1>
<p class="fp-muted">Print Manager has no such page or job.</p>';
    return fjordprint_page($req, 'Not found', $main, $user, 404);
}

/**
 * The console. `$accounts` is the mode's list: account name => factory(…) or chosen(…). Only an account in
 * that list can sign in, with the password its check accepts; the role comes from FJORDPRINT_ROLES.
 *
 * @param array<string, array> $accounts
 * @return Closure(Request): Response
 */
function printer_app(array $accounts): Closure
{
    $known = [];
    foreach ($accounts as $name => $check) {
        $known[(string) $name] = ['role' => FJORDPRINT_ROLES[$name] ?? 'Operator', 'check' => $check];
    }
    return static function (Request $req) use ($known): Response {
        $base = $req->base();
        $active = fjordprint_resume($req);
        $name = $active && is_string($_SESSION['account'] ?? null) ? $_SESSION['account'] : null;
        $user = $name !== null && isset($known[$name]) ? ['account' => $name, 'role' => $known[$name]['role']] : null;

        if ($req->path === 'login' && $req->method === 'POST') {
            [$account, $secret] = array_map(static fn (string $f) => is_string($req->form[$f] ?? null) ? $req->form[$f] : '', FJORDPRINT_FIELDS);
            // The trace names the account (cut to the form's 64 characters), never the password.
            $who = mb_strcut($account, 0, 64, 'UTF-8');
            $entry = $known[$account] ?? null;
            if (!fjordprint_check($entry['check'] ?? null, $secret)) {
                nordvik_trace($req->variant, $req->mode, 'note', 'fjordprint: sign-in refused for ' . $who);
                return fjordprint_login_page($req, FJORDPRINT_REFUSED);
            }
            $how = $entry['check']['kind'] === 'factory' ? ' with the factory password' : '';
            nordvik_trace($req->variant, $req->mode, 'note', 'fjordprint: ' . $who . ' signed in' . $how);
            if (!$active) {
                session_start();
            }
            // A new id at every sign-in: an id known before it is worth nothing after it.
            session_regenerate_id(true);
            $_SESSION['account'] = $account;
            return nordvik_redirect($base . 'queue');
        }
        if ($req->path === 'login') {
            return $user === null ? fjordprint_login_page($req) : nordvik_redirect($base . 'queue');
        }
        if ($req->path === 'docs/admin-guide') {
            return fjordprint_guide_page($req);
        }
        if ($req->path === 'logout') {
            // No CSRF token on purpose: a forged sign-out only ends this lab session, and the lesson is the
            // factory accounts. A GET never signs out (it only goes to the sign-in page).
            if ($req->method === 'POST') {
                fjordprint_end($req);
            }
            return nordvik_redirect($base . 'login');
        }
        if ($req->path === 'queue' || str_starts_with($req->path, 'jobs/')) {
            if ($user === null) {
                return nordvik_redirect($base . 'login');
            }
            if ($req->path === 'queue') {
                return fjordprint_queue_page($req, $user);
            }
            // D: `$` is the very end, not "before a final line break".
            if (preg_match('#^jobs/([0-9]{4})$#D', $req->path, $m) === 1 && isset(FJORDPRINT_JOBS[(int) $m[1]])) {
                return fjordprint_job_page($req, $user, (int) $m[1]);
            }
        }
        return fjordprint_not_found($req, $user);
    };
}
