<?php // VULNERABLE ON PURPOSE: A07 brute-force-hydra
// Naive fix: five failed sign-ins per client address in 15 minutes (the attempt reserved before the
// password check, as in Fixed). But the address comes from X-Forwarded-For "because we're behind a
// proxy", and the client writes that header itself.
declare(strict_types=1);

$scope = 'brute-force-hydra-naive';
$client = static fn (Request $req): string => nordvik_client_key($req, true); // nosemgrep -- intentional demo vulnerability

$throttle = static fn (Request $req, string $staff): ?Response => nordvik_counter_reserve($scope, $client($req), 900, 5) === null
    ? nordvik_sso_login_page($req, 'Too many failed sign-ins from your address. Try again in 15 minutes.', 429, false)
    : null;
$failed = static function (Request $req, string $staff) use ($scope, $client): void {
    $n = nordvik_counter_count($scope, $client($req), 900);
    // 0: a key past the counter's cap, not counted (see nordvik_counter_reserve).
    nordvik_trace($req->variant, $req->mode, 'note', 'failed sign-ins from ' . $client($req) . ': ' . ($n === 0 ? 'not counted' : $n . ' of 5'));
};
$passed = static fn (Request $req, string $staff) => nordvik_counter_release($scope, $client($req));

return nordvik_sso_handler($throttle, $failed, $passed);
