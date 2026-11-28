<?php // VULNERABLE ON PURPOSE: A07 session-fixation
// Naive fix: strict mode on, so PHP refuses an id it never issued and starts a new session instead.
// A made-up id is useless now. But the sign-in still keeps the id it was given, and anyone can ask
// the intranet for a real one: open the sign-in page, keep the cookie, and toss that.
declare(strict_types=1);

require_once __DIR__ . '/signin.php';

$start = static function (Request $req): void {
    nordvik_sso_session($req);
    ini_set('session.use_strict_mode', '1');
    session_start();
};
$signedIn = static function (array $staff): void {
    $_SESSION['staff'] = $staff['username']; // nosemgrep -- intentional demo vulnerability
};

return nordvik_fixation_handler($start, $signedIn);
