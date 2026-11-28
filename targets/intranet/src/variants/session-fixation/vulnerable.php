<?php // VULNERABLE ON PURPOSE: A07 session-fixation
// PHP's session defaults: strict mode is off, so session_start() takes whatever id the browser brings
// and makes a session of it, and the sign-in keeps that id. Whoever chose the id before the sign-in
// (a cookie tossed from another 127.0.0.1 port, or from a sibling subdomain) is signed in with it after.
declare(strict_types=1);

require_once __DIR__ . '/signin.php';

$start = static function (Request $req): void {
    nordvik_sso_session($req);
    ini_set('session.use_strict_mode', '0'); // nosemgrep -- intentional demo vulnerability
    session_start();
};
$signedIn = static function (array $staff): void {
    $_SESSION['staff'] = $staff['username']; // nosemgrep -- intentional demo vulnerability
};

return nordvik_fixation_handler($start, $signedIn);
