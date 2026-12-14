<?php
declare(strict_types=1);

// The staff single sign-on of the A07 intranet lessons: accounts, PHP sessions, failure counters and
// the sign-in handler the brute-force and spraying modes share. Ordinary, safe code: a lesson's flaw
// lives in its mode file (a throttle, a failure hook, or how a mode starts its session).

require_once __DIR__ . '/layout.php';
require_once __DIR__ . '/quiet.php';

/** The variants whose whole intranet is behind the sign-in (app.php sends their empty path to the mode). */
const NORDVIK_SSO_VARIANTS = ['brute-force-hydra', 'password-spraying', 'session-fixation', 'log-injection', 'brute-force-no-alert', 'rag-hr-leak'];
const NORDVIK_SSO_COOKIE = 'NORDVIK_SSO';
/** The only form fields the sign-in reads. */
const NORDVIK_SSO_FIELDS = ['staff', 'secret'];
const NORDVIK_SSO_SESSIONS = '/tmp/nordvik-sso-sessions';
const NORDVIK_SSO_COUNTERS = '/tmp/nordvik-sso';
/**
 * At most this many tracked keys per counter file besides the staff accounts (which are always
 * tracked): the tmpfs is 16 MB. A key beyond it is not tracked and counts as 0.
 */
const NORDVIK_COUNTER_MAX = 500;
/** Failures kept per key: a count stops here, well above any lesson's limit. */
const NORDVIK_COUNTER_HISTORY = 50;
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

/** A private folder under /tmp (the container is read-only), made on first use; one that was already there is made private too. */
function nordvik_sso_dir(string $dir): string
{
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
        throw new RuntimeException('no folder ' . $dir);
    }
    if ((fileperms($dir) & 0777) !== 0700 && !@chmod($dir, 0700)) {
        throw new RuntimeException('folder not private: ' . $dir);
    }
    return $dir;
}

/**
 * Sets up the mode's session without starting it: the cookie name, a store of its own per variant
 * and mode (one mode's sessions never sign anyone in to another), and the cookie on the mode's path,
 * HttpOnly and SameSite=Lax. PHP's garbage collection is set explicitly (the php image ships no
 * php.ini): an hour without use and a session file goes. Strict mode is left as it is: that is a mode's choice.
 */
function nordvik_sso_session(Request $req): void
{
    nordvik_sso_dir(NORDVIK_SSO_SESSIONS);
    session_name(NORDVIK_SSO_COOKIE);
    session_save_path(nordvik_sso_dir(NORDVIK_SSO_SESSIONS . '/' . $req->variant . '-' . $req->mode));
    session_set_cookie_params(['lifetime' => 0, 'path' => $req->base(), 'httponly' => true, 'samesite' => 'Lax']);
    ini_set('session.gc_probability', '1');
    ini_set('session.gc_divisor', '100');
    ini_set('session.gc_maxlifetime', '3600');
}

/** The safe start: only ids this server issued are accepted (an unknown one gets a fresh id). */
function nordvik_sso_begin(Request $req): void
{
    nordvik_sso_session($req);
    ini_set('session.use_strict_mode', '1');
    session_start();
}

/**
 * The safe start, but only for a session that exists: the cookie must name a session file of this
 * mode. Otherwise nothing starts (no file, no cookie), so pages before a sign-in store nothing.
 */
function nordvik_sso_resume(Request $req): bool
{
    nordvik_sso_session($req);
    $id = $_COOKIE[NORDVIK_SSO_COOKIE] ?? null;
    // D: `$` is the very end, not "before a final line break".
    if (!is_string($id) || preg_match('/^[A-Za-z0-9,-]{22,256}$/D', $id) !== 1 || !is_file(session_save_path() . '/sess_' . $id)) {
        return false;
    }
    nordvik_sso_begin($req);
    return true;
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
 * Runs `$fn` on a scope's failures (stored key => list of unix times) under a lock, and writes back
 * what it returns when `$write`. The new content is encoded before the file is touched, so a failed
 * encoding throws and leaves the file as it was.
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
            $json = json_encode($data, JSON_THROW_ON_ERROR);
            ftruncate($handle, 0);
            rewind($handle);
            fwrite($handle, $json);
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

/**
 * The stored form of a key: 16 hex characters of its SHA-256, whatever was posted (any length, any
 * bytes), with a `k` in front so it never reads as a number.
 */
function nordvik_counter_id(string $key): string
{
    return 'k' . substr(hash('sha256', $key), 0, 16);
}

/** The stored keys of the twelve staff accounts: always tracked, never counted against the cap. */
function nordvik_counter_staff_ids(): array
{
    static $ids = null;
    return $ids ??= array_fill_keys(array_map('nordvik_counter_id', array_map('strval', array_keys(nordvik_sso_accounts()))), true);
}

/**
 * The stored key that counts `$key`, or null when it is not tracked (it then counts as 0). A real
 * staff ID is always tracked. Any other key is tracked while fewer than NORDVIK_COUNTER_MAX other
 * keys are, and stays tracked until its failures leave the window: new keys never push it out. So a
 * flood of made-up staff IDs (or forged addresses) can neither reset a real account's count nor
 * add to it: no key ever shares a count with another.
 */
function nordvik_counter_slot(array $data, string $key): ?string
{
    $id = nordvik_counter_id($key);
    $staff = nordvik_counter_staff_ids();
    if (isset($data[$id]) || isset($staff[$id])) {
        return $id;
    }
    return count(array_diff_key($data, $staff)) < NORDVIK_COUNTER_MAX ? $id : null;
}

/** Every key's failures inside the window; keys with none are dropped. */
function nordvik_counter_prune(array $data, float $since): array
{
    $kept = [];
    foreach ($data as $k => $times) {
        $recent = nordvik_counter_recent($times, $since);
        if ($recent !== []) {
            $kept[(string) $k] = $recent;
        }
    }
    return $kept;
}

/**
 * Records a failure for `$key` and returns its failures in the last `$windowSeconds` (this one
 * included), at most NORDVIK_COUNTER_HISTORY; 0 for a key that is not tracked. Every write prunes the
 * file to the window, so it holds only what still counts: the twelve staff accounts and at most 500
 * other keys, 50 times each (about 400 KB).
 */
function nordvik_counter_add(string $scope, string $key, int $windowSeconds): int
{
    $now = round(microtime(true), 3);
    $since = $now - $windowSeconds;
    return nordvik_counter_locked($scope, true, static function (array $data) use ($key, $now, $since): array {
        $kept = nordvik_counter_prune($data, $since);
        $slot = nordvik_counter_slot($kept, $key);
        if ($slot === null) {
            return [0, $kept];
        }
        $times = $kept[$slot] ?? [];
        $times[] = $now;
        $kept[$slot] = array_slice($times, -NORDVIK_COUNTER_HISTORY);
        return [count($kept[$slot]), $kept];
    });
}

/**
 * Checks and records an attempt for `$key` in one step, under one lock, so parallel requests can't all
 * pass a check that only one of them should: with fewer than `$limit` attempts in the last
 * `$windowSeconds`, it records this one and returns the new count; at the limit it returns null (refuse).
 * A key the counter can't track (beyond the 500 non-staff keys) is let through unrecorded: 0. Real
 * staff are always tracked, so they always count. The cost, which the lessons state: after a flood of
 * 500 made-up IDs in the window, a further made-up ID is no longer counted, so an attacker can tell a
 * real account (locks after `$limit` failures) from a made-up one (never locks) at about `$limit` + 1
 * requests per candidate, and locks the real account doing so. Refusing such keys instead would be a
 * one-request oracle, so no bounded counter can make the two look alike; a per-source limit is what
 * makes the flood expensive. A correct password gives the attempt back with nordvik_counter_release.
 */
function nordvik_counter_reserve(string $scope, string $key, int $windowSeconds, int $limit): ?int
{
    $now = round(microtime(true), 3);
    $since = $now - $windowSeconds;
    $refused = -1;
    $count = nordvik_counter_locked($scope, true, static function (array $data) use ($key, $now, $since, $limit, $refused): array {
        $kept = nordvik_counter_prune($data, $since);
        $slot = nordvik_counter_slot($kept, $key);
        if ($slot === null) {
            return [0, $kept];
        }
        $times = $kept[$slot] ?? [];
        if (count($times) >= $limit) {
            return [$refused, $kept];
        }
        $times[] = $now;
        $kept[$slot] = array_slice($times, -NORDVIK_COUNTER_HISTORY);
        return [count($kept[$slot]), $kept];
    });
    return $count === $refused ? null : $count;
}

/** Gives back `$key`'s newest attempt (a reservation that ended in a correct password). */
function nordvik_counter_release(string $scope, string $key): void
{
    nordvik_counter_locked($scope, true, static function (array $data) use ($key): array {
        $id = nordvik_counter_id($key);
        if (isset($data[$id]) && is_array($data[$id])) {
            $times = $data[$id];
            sort($times);
            array_pop($times);
            if ($times === []) {
                unset($data[$id]);
            } else {
                $data[$id] = array_values($times);
            }
        }
        return [0, $data];
    });
}

/** `$key`'s failures in the last `$windowSeconds` (0 for a key that is not tracked). */
function nordvik_counter_count(string $scope, string $key, int $windowSeconds): int
{
    $since = microtime(true) - $windowSeconds;
    return nordvik_counter_locked($scope, false, static function (array $data) use ($key, $since): array {
        $kept = nordvik_counter_prune($data, $since);
        $slot = nordvik_counter_slot($kept, $key);
        return [$slot === null ? 0 : count($kept[$slot] ?? []), $data];
    });
}

/**
 * The brute-force and spraying modes' whole handler. `$throttle(Request, string $staff): ?Response`
 * runs before the password is checked (a refusal, or null to go on); `$failed(Request, string $staff)`
 * runs after a wrong password, `$passed(Request, string $staff)` after a right one (to give back an
 * attempt the throttle reserved). So the mode file is only those closures, and the Fix is the throttle.
 *
 * @param Closure(Request, string): ?Response $throttle
 * @param Closure(Request, string): void $failed
 * @param ?Closure(Request, string): void $passed
 * @return Closure(Request): Response
 */
function nordvik_sso_handler(Closure $throttle, Closure $failed, ?Closure $passed = null): Closure
{
    return static function (Request $req) use ($throttle, $failed, $passed): Response {
        // A session only for a cookie that names one; the sign-in starts a new one.
        $active = nordvik_sso_resume($req);
        $base = $req->base();
        $staff = $active ? nordvik_sso_staff() : null;
        if ($req->path === 'sso/login' && $req->method === 'POST') {
            [$name, $secret] = array_map(static fn (string $f) => is_string($req->form[$f] ?? null) ? $req->form[$f] : '', NORDVIK_SSO_FIELDS);
            // The trace names the staff ID (cut to the form's 64 characters), never the password.
            $who = mb_strcut($name, 0, 64, 'UTF-8');
            $refusal = $throttle($req, $name);
            if ($refusal !== null) {
                nordvik_trace($req->variant, $req->mode, 'note', 'sign-in refused (' . $refusal->status . '): ' . $who);
                return $refusal;
            }
            $account = nordvik_sso_verify($name, $secret);
            if ($account === null) {
                nordvik_trace($req->variant, $req->mode, 'note', 'wrong password: ' . $who);
                $failed($req, $name);
                return nordvik_sso_login_page($req, 'Wrong staff ID or password.');
            }
            if ($passed !== null) {
                $passed($req, $name);
            }
            nordvik_trace($req->variant, $req->mode, 'note', 'signed in: ' . $account['username']);
            if (!$active) {
                nordvik_sso_begin($req);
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
