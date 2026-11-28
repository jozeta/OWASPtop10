<?php
// Fixed: a new session id at the sign-in, and the old session deleted, so whatever id the browser had
// before (planted, or issued to the attacker) is worth nothing after it. Strict mode stays on, so a
// made-up id never becomes a session in the first place.
declare(strict_types=1);

require_once __DIR__ . '/signin.php';

$start = static function (Request $req): void {
    nordvik_sso_session($req);
    ini_set('session.use_strict_mode', '1');
    session_start();
};
$signedIn = static function (array $staff): void {
    session_regenerate_id(true);
    $_SESSION['staff'] = $staff['username'];
};

return nordvik_fixation_handler($start, $signedIn);
