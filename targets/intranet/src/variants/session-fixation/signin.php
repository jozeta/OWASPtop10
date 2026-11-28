<?php
declare(strict_types=1);

// The session-fixation lesson's staff sign-in, the same in every mode: the sign-in page always has a
// session (its id is what the attacker plants, or asks the intranet for), the form checks the staff
// ID and password, and a signed-in member of staff gets the directory. Other pages start a session
// only when the browser brings a cookie. Only how a mode starts the session and what it does once the
// password is right differ (vulnerable.php, naive.php, fixed.php). Ordinary, safe code otherwise.

/** The first 8 characters of the session id: enough to tell ids apart in the trace, never the whole id. */
function nordvik_fixation_short_id(): string
{
    return substr((string) session_id(), 0, 8);
}

/**
 * The lesson's whole handler. `$start(Request)` starts the session (the mode's lines), and
 * `$signedIn(array $staff)` runs once the password is right; after each, a `session` trace event
 * names the id by its first 8 characters.
 *
 * @param Closure(Request): void $start
 * @param Closure(array): void $signedIn
 * @return Closure(Request): Response
 */
function nordvik_fixation_handler(Closure $start, Closure $signedIn): Closure
{
    return static function (Request $req) use ($start, $signedIn): Response {
        $base = $req->base();
        $brought = $_COOKIE[NORDVIK_SSO_COOKIE] ?? null;
        $active = false;
        if ($req->path === 'sso/login' || is_string($brought)) {
            $start($req);
            $active = session_status() === PHP_SESSION_ACTIVE;
            if ($active) {
                $whose = $brought === session_id() ? 'the id the browser brought' : 'a new id';
                nordvik_trace($req->variant, $req->mode, 'session', 'session ' . nordvik_fixation_short_id() . ' (' . $whose . ')');
            } else {
                // A cookie PHP won't take as an id (illegal characters, too long) starts no session:
                // expire it, and on the sign-in the browser gets the form again, with a clean slate.
                nordvik_trace($req->variant, $req->mode, 'session', 'no session: the cookie is not a session id');
                nordvik_sso_end($req);
                if ($req->path === 'sso/login') {
                    return nordvik_sso_login_page($req);
                }
            }
        }
        $staff = $active ? nordvik_sso_staff() : null;
        if ($req->path === 'sso/login' && $req->method === 'POST') {
            [$name, $secret] = array_map(static fn (string $f) => is_string($req->form[$f] ?? null) ? $req->form[$f] : '', NORDVIK_SSO_FIELDS);
            $account = nordvik_sso_verify($name, $secret);
            if ($account === null) {
                // The trace names the staff ID (cut to the form's 64 characters), never the password.
                nordvik_trace($req->variant, $req->mode, 'note', 'wrong password: ' . mb_strcut($name, 0, 64, 'UTF-8'));
                return nordvik_sso_login_page($req, 'Wrong staff ID or password.');
            }
            $signedIn($account);
            nordvik_trace($req->variant, $req->mode, 'session', 'signed in: ' . $account['username'] . ', session ' . nordvik_fixation_short_id());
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
