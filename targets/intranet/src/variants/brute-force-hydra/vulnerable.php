<?php // VULNERABLE ON PURPOSE: A07 brute-force-hydra
// The staff sign-on checks the password and nothing else: no limit on wrong guesses, so a tool can
// try a whole list of passwords against one staff ID as fast as the server answers.
declare(strict_types=1);

$throttle = fn () => null; // nosemgrep -- intentional demo vulnerability
$failed = fn () => null; // nosemgrep -- intentional demo vulnerability

return nordvik_sso_handler($throttle, $failed);
