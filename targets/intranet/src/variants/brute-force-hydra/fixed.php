<?php
// Fixed: failures are counted per account, the staff ID the guesses are aimed at, whatever address
// they come from. Five in 15 minutes and the account is locked, with the same page whether or not
// the account exists. The attempt is reserved before the password is checked, in one step under the
// counter's lock, so parallel guesses can't all slip past the check; the right password gives it back.
declare(strict_types=1);

$scope = 'brute-force-hydra-fixed';
$account = static fn (string $staff): string => strtolower($staff);

$throttle = static fn (Request $req, string $staff): ?Response => nordvik_counter_reserve($scope, $account($staff), 900, 5) === null
    ? nordvik_sso_login_page($req, 'This account is locked for 15 minutes after too many failed sign-ins.', 429, false)
    : null;
$failed = static function (Request $req, string $staff) use ($scope, $account): void {
    $n = nordvik_counter_count($scope, $account($staff), 900);
    // 0: a key past the counter's cap, not counted (see nordvik_counter_reserve).
    nordvik_trace($req->variant, $req->mode, 'note', 'failed sign-ins for ' . $account($staff) . ': ' . ($n === 0 ? 'not counted' : $n . ' of 5'));
};
$passed = static fn (Request $req, string $staff) => nordvik_counter_release($scope, $account($staff));

return nordvik_sso_handler($throttle, $failed, $passed);
