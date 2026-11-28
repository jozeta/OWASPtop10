<?php
// Fixed: the per-account lock stays, and failures are counted per source as well, across accounts:
// five wrong passwords from one address in 15 minutes, whichever staff IDs they were aimed at, and
// that address gets no more password checks. The address is the connection's (REMOTE_ADDR), never a
// header the client writes. The source is checked first, and a refused guess counts against no
// account, so a cut-off source can't go on to lock out real staff. Both attempts are reserved before
// the password check, in one step each under the counter's lock; the right password gives them back.
declare(strict_types=1);

$accounts = 'password-spraying-fixed-account';
$sources = 'password-spraying-fixed-source';
$account = static fn (string $staff): string => strtolower($staff);
$source = static fn (Request $req): string => nordvik_client_key($req, false);

$throttle = static function (Request $req, string $staff) use ($accounts, $sources, $account, $source): ?Response {
    if (nordvik_counter_reserve($sources, $source($req), 900, 5) === null) {
        return nordvik_sso_login_page($req, 'Too many failed sign-ins from your address. Try again in 15 minutes.', 429, false);
    }
    if (nordvik_counter_reserve($accounts, $account($staff), 900, 5) === null) {
        // No password check for a locked account, so the source gets its attempt back. Release removes
        // the source's newest attempt, which under concurrency may be another request's: the count is the same.
        nordvik_counter_release($sources, $source($req));
        return nordvik_sso_login_page($req, 'This account is locked for 15 minutes after too many failed sign-ins.', 429, false);
    }
    return null;
};
$failed = static function (Request $req, string $staff) use ($accounts, $sources, $account, $source): void {
    $from = nordvik_counter_count($sources, $source($req), 900);
    nordvik_trace($req->variant, $req->mode, 'note', 'failed sign-ins from ' . $source($req) . ': ' . $from . ' of 5');
    $for = nordvik_counter_count($accounts, $account($staff), 900);
    nordvik_trace($req->variant, $req->mode, 'note', 'failed sign-ins for ' . $account($staff) . ': ' . $for . ' of 5');
};
$passed = static function (Request $req, string $staff) use ($accounts, $sources, $account, $source): void {
    nordvik_counter_release($sources, $source($req));
    nordvik_counter_release($accounts, $account($staff));
};

return nordvik_sso_handler($throttle, $failed, $passed);
