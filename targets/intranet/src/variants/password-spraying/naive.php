<?php // VULNERABLE ON PURPOSE: A07 password-spraying
// Naive fix, after the brute-force report: five failed sign-ins for one account in 15 minutes lock
// it (reserved before the password check, as in brute-force-hydra's Fixed). But the count is per
// account only: a spray makes one failure per account, so it never locks anything.
declare(strict_types=1);

$scope = 'password-spraying-naive';
$account = static fn (string $staff): string => strtolower($staff); // nosemgrep -- intentional demo vulnerability

$throttle = static fn (Request $req, string $staff): ?Response => nordvik_counter_reserve($scope, $account($staff), 900, 5) === null
    ? nordvik_sso_login_page($req, 'This account is locked for 15 minutes after too many failed sign-ins.', 429, false)
    : null;
$failed = static function (Request $req, string $staff) use ($scope, $account): void {
    $n = nordvik_counter_count($scope, $account($staff), 900);
    nordvik_trace($req->variant, $req->mode, 'note', 'failed sign-ins for ' . $account($staff) . ': ' . $n . ' of 5');
};
$passed = static fn (Request $req, string $staff) => nordvik_counter_release($scope, $account($staff));

return nordvik_sso_handler($throttle, $failed, $passed);
