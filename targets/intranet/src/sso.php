<?php
declare(strict_types=1);

// The staff single sign-on of the A07 intranet lessons: accounts, PHP sessions, failure counters and
// the sign-in handler the brute-force and spraying modes share. Ordinary, safe code: a lesson's flaw
// lives in its mode file (a throttle, a failure hook, or how a mode starts its session).

require_once __DIR__ . '/layout.php';
require_once __DIR__ . '/quiet.php';

/** The variants whose whole intranet is behind the sign-in (app.php sends their empty path to the mode). */
const NORDVIK_SSO_VARIANTS = ['brute-force-hydra', 'password-spraying', 'session-fixation'];
const NORDVIK_SSO_COOKIE = 'NORDVIK_SSO';
/** The only form fields the sign-in reads. */
const NORDVIK_SSO_FIELDS = ['staff', 'secret'];
const NORDVIK_SSO_SESSIONS = '/tmp/nordvik-sso-sessions';
const NORDVIK_SSO_COUNTERS = '/tmp/nordvik-sso';
/** At most this many keys per counter file, and failures kept per key: the tmpfs is 16 MB. */
const NORDVIK_COUNTER_MAX = 500;
/** An unknown staff ID is checked against this (bcrypt, cost 10, of a random value), so it costs as much as a wrong password. */
const NORDVIK_SSO_DUMMY_HASH = '$2y$10$svSZP4rhUgGJtuO0NlIDtep5RPd7eWmSN7XizVlP7676Cr7p.hMDO'; // nosemgrep: generic.secrets.security.detected-bcrypt-hash.detected-bcrypt-hash -- the hash of a random value nobody knows; secret-scan:allow

/** @return array<string, array{name: string, title: string, hash: string}> */
function nordvik_sso_accounts(): array
{
    static $accounts = null;
    return $accounts ??= require '/var/www/data/staff-accounts.php';
}

/** The account (['username', 'name', 'title']) when the secret is right, else null. */
function nordvik_sso_verify(string $staff, string $secret): ?array
{
    $account = nordvik_sso_accounts()[$staff] ?? null;
    // The same bcrypt work whether or not the staff ID exists: no timing difference between the two.
    $ok = password_verify($secret, $account['hash'] ?? NORDVIK_SSO_DUMMY_HASH);
    if ($account === null || !$ok) {
        return null;
    }
    return ['username' => $staff, 'name' => $account['name'], 'title' => $account['title']];
}

/** A private folder under /tmp (the container is read-only), made on first use. */
function nordvik_sso_dir(string $dir): string
{
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
        throw new RuntimeException('no folder ' . $dir);
    }
    return $dir;
}

/**
 * Sets up the mode's session without starting it: the cookie name, a store of its own per variant
 * and mode (one mode's sessions never sign anyone in to another), and the cookie on the mode's path,
 * HttpOnly and SameSite=Lax. Strict mode is left as it is: that is a mode's choice.
 */
function nordvik_sso_session(Request $req): void
{
    nordvik_sso_dir(NORDVIK_SSO_SESSIONS);
    session_name(NORDVIK_SSO_COOKIE);
    session_save_path(nordvik_sso_dir(NORDVIK_SSO_SESSIONS . '/' . $req->variant . '-' . $req->mode));
    session_set_cookie_params(['lifetime' => 0, 'path' => $req->base(), 'httponly' => true, 'samesite' => 'Lax']);
}

/** The safe start: only ids this server issued are accepted (an unknown one gets a fresh id). */
function nordvik_sso_begin(Request $req): void
{
    nordvik_sso_session($req);
    ini_set('session.use_strict_mode', '1');
    session_start();
}

/** The safe sign-in: a new session id first, so an id known before the sign-in is worth nothing after it. */
function nordvik_sso_complete(array $staff): void
{
    session_regenerate_id(true);
    $_SESSION['staff'] = $staff['username'];
}

/** The signed-in account (['username', 'name', 'title']), or null. */
function nordvik_sso_staff(): ?array
{
    $username = $_SESSION['staff'] ?? null;
    $account = is_string($username) ? (nordvik_sso_accounts()[$username] ?? null) : null;
    return $account === null ? null : ['username' => $username, 'name' => $account['name'], 'title' => $account['title']];
}

/** Ends the session: its data, its file and the cookie. */
function nordvik_sso_end(Request $req): void
{
    $_SESSION = [];
    if (session_status() === PHP_SESSION_ACTIVE) {
        session_destroy();
    }
    if (!headers_sent()) {
        setcookie(NORDVIK_SSO_COOKIE, '', ['expires' => 1, 'path' => $req->base(), 'httponly' => true, 'samesite' => 'Lax']);
    }
}

function nordvik_redirect(string $location): Response
{
    return new Response(303, '', ['Location' => $location]);
}

/** "Nordvik sign-in": the form, or with `$form` false only the message and a "Try again" link. */
function nordvik_sso_login_page(Request $req, ?string $message = null, int $status = 200, bool $form = true): Response
{
    $action = $req->base() . 'sso/login';
    $alert = $message === null ? '' : '<p class="alert" role="alert">' . nordvik_e($message) . '</p>';
    $body = $form
        ? '<form class="signin-form" method="post" action="' . nordvik_e($action) . '" autocomplete="off">
<label>Staff ID <input name="staff" type="text" required maxlength="64" ' . NORDVIK_QUIET . '></label>
<label>Password <input name="secret" type="text" class="masked" required maxlength="128" ' . NORDVIK_QUIET . '></label>
<button type="submit">Sign in</button>
</form>'
        : '<p><a href="' . nordvik_e($action) . '">Try again</a></p>';
    $main = '<main class="signin">
<h1>Nordvik sign-in</h1>
<p class="muted">One account for every Nordvik staff tool. Use your staff ID, as in firstname.lastname.</p>
' . $alert . $body . '
</main>';
    return new Response($status, nordvik_shell('Nordvik sign-in', $req->base(), '', $main));
}

/** The directory, signed in as `$staff`. */
function nordvik_sso_home(Request $req, array $staff): Response
{
    return nordvik_directory($req->base(), $staff);
}

/** The client's address: REMOTE_ADDR, or the first X-Forwarded-For value when the mode trusts that header. */
function nordvik_client_key(Request $req, bool $trustForwarded): string
{
    $remote = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
    if ($trustForwarded) {
        $forwarded = trim(explode(',', (string) ($_SERVER['HTTP_X_FORWARDED_FOR'] ?? ''))[0]);
        if ($forwarded !== '') {
            return substr($forwarded, 0, 64);
        }
    }
    return $remote;
}

/** The counter file of a scope (`<variant>-<mode>`, a plain name). */
function nordvik_counter_file(string $scope): string
{
    // D: `$` is the very end, not "before a final line break".
    if (preg_match('/^[a-z0-9][a-z0-9-]{0,79}$/D', $scope) !== 1) {
        throw new InvalidArgumentException('bad counter scope');
    }
    return nordvik_sso_dir(NORDVIK_SSO_COUNTERS) . '/' . $scope . '.json';
}

/**
 * Runs `$fn` on a scope's failures (key => list of unix times) under a lock, and writes back what it
 * returns when `$write`. Keys are stored with a `k:` prefix, so a numeric key stays a string.
 */
function nordvik_counter_locked(string $scope, bool $write, Closure $fn): int
{
    $handle = fopen(nordvik_counter_file($scope), 'c+');
    if ($handle === false) {
        throw new RuntimeException('no counter file');
    }
    try {
        flock($handle, $write ? LOCK_EX : LOCK_SH);
        $data = json_decode((string) stream_get_contents($handle), true);
        [$count, $data] = $fn(is_array($data) ? $data : []);
        if ($write) {
            ftruncate($handle, 0);
            rewind($handle);
            fwrite($handle, (string) json_encode($data));
            fflush($handle);
        }
        return $count;
    } finally {
        flock($handle, LOCK_UN);
        fclose($handle);
    }
}

/** A key's failures inside the window. */
function nordvik_counter_recent(mixed $times, float $since): array
{
    return is_array($times) ? array_values(array_filter($times, static fn ($t) => is_numeric($t) && $t > $since)) : [];
}

/** Records a failure for `$key` and returns its failures in the last `$windowSeconds` (this one included). */
function nordvik_counter_add(string $scope, string $key, int $windowSeconds): int
{
    $now = microtime(true);
    $since = $now - $windowSeconds;
    return nordvik_counter_locked($scope, true, static function (array $data) use ($key, $now, $since): array {
        // Prune every key to the window, so the file holds only what still counts.
        $kept = [];
        foreach ($data as $k => $times) {
            $recent = nordvik_counter_recent($times, $since);
            if ($recent !== []) {
                $kept[$k] = $recent;
            }
        }
        $id = 'k:' . $key;
        $mine = $kept[$id] ?? [];
        unset($kept[$id]);
        $mine[] = $now;
        // The newest key goes last; the keys failed longest ago go first once there are too many.
        $kept[$id] = array_slice($mine, -NORDVIK_COUNTER_MAX);
        if (count($kept) > NORDVIK_COUNTER_MAX) {
            uasort($kept, static fn (array $a, array $b) => end($a) <=> end($b));
            $kept = array_slice($kept, -NORDVIK_COUNTER_MAX, null, true);
        }
        return [count($kept[$id]), $kept];
    });
}

/** `$key`'s failures in the last `$windowSeconds`. */
function nordvik_counter_count(string $scope, string $key, int $windowSeconds): int
{
    $since = microtime(true) - $windowSeconds;
    return nordvik_counter_locked($scope, false, static fn (array $data): array => [count(nordvik_counter_recent($data['k:' . $key] ?? [], $since)), $data]);
}

/**
 * The brute-force and spraying modes' whole handler. `$throttle(Request, string $staff): ?Response`
 * runs before the password is checked (a refusal, or null to go on); `$failed(Request, string $staff)`
 * runs after a wrong password. So the mode file is only those two closures, and the Fix is the throttle.
 *
 * @param Closure(Request, string): ?Response $throttle
 * @param Closure(Request, string): void $failed
 * @return Closure(Request): Response
 */
function nordvik_sso_handler(Closure $throttle, Closure $failed): Closure
{
    return static function (Request $req) use ($throttle, $failed): Response {
        nordvik_sso_begin($req);
        $base = $req->base();
        $staff = nordvik_sso_staff();
        if ($req->path === 'sso/login' && $req->method === 'POST') {
            [$name, $secret] = array_map(static fn (string $f) => is_string($req->form[$f] ?? null) ? $req->form[$f] : '', NORDVIK_SSO_FIELDS);
            $refusal = $throttle($req, $name);
            if ($refusal !== null) {
                return $refusal;
            }
            $account = nordvik_sso_verify($name, $secret);
            if ($account === null) {
                $failed($req, $name);
                return nordvik_sso_login_page($req, 'Wrong staff ID or password.');
            }
            nordvik_sso_complete($account);
            return nordvik_redirect($base);
        }
        if ($req->path === 'sso/login') {
            return $staff === null ? nordvik_sso_login_page($req) : nordvik_redirect($base);
        }
        if ($req->path === 'sso/logout' && $req->method === 'POST') {
            nordvik_sso_end($req);
            return nordvik_redirect($base . 'sso/login');
        }
        if ($staff === null) {
            return nordvik_redirect($base . 'sso/login');
        }
        if ($req->path === '') {
            return nordvik_sso_home($req, $staff);
        }
        return nordvik_not_found($base, $staff);
    };
}
