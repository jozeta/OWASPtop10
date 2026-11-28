<?php // VULNERABLE ON PURPOSE: A07 password-spraying
// The staff sign-on checks the password and nothing else: no limit on wrong guesses, per account or
// per source, so one likely password can be tried against every name on the staff list.
declare(strict_types=1);

$throttle = fn () => null; // nosemgrep -- intentional demo vulnerability
$failed = fn () => null; // nosemgrep -- intentional demo vulnerability

return nordvik_sso_handler($throttle, $failed);
