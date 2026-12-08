<?php // VULNERABLE ON PURPOSE: A09 brute-force-no-alert
// Every failed sign-in is logged, but no rule reads the log: a brute force runs to its end and nobody is told.
declare(strict_types=1);

require_once __DIR__ . '/alerts.php';

$alerting = static fn (string $staff, string $ip, Closure $reached): array => []; // nosemgrep -- intentional demo vulnerability

return nordvik_brute_force_no_alert($alerting);
