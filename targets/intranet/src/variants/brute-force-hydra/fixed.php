<?php
// Fixed: failures are counted per account, the staff ID the guesses are aimed at, whatever address
// they come from. Five in 15 minutes and the account is locked, with the same page whether or not
// the account exists. The lock is checked before the password, so the right one is refused too.
declare(strict_types=1);

$scope = 'brute-force-hydra-fixed';
$account = static fn (string $staff): string => strtolower($staff);

$throttle = static fn (Request $req, string $staff): ?Response => nordvik_counter_count($scope, $account($staff), 900) >= 5
    ? nordvik_sso_login_page($req, 'This account is locked for 15 minutes after too many failed sign-ins.', 429, false)
    : null;
$failed = static function (Request $req, string $staff) use ($scope, $account): void {
    $n = nordvik_counter_add($scope, $account($staff), 900);
    nordvik_trace($req->variant, $req->mode, 'note', 'failed sign-ins for ' . $account($staff) . ': ' . $n . ' of 5');
};

return nordvik_sso_handler($throttle, $failed);
