<?php // VULNERABLE ON PURPOSE: A09 brute-force-no-alert
// Naive fix: an alert on 20 failed sign-ins from one address in 10 minutes. Bypass: a password spray makes one guess
// per account, 13 failures across the staff list, so no address reaches 20 (and a botnet spreads them anyway).
declare(strict_types=1);

require_once __DIR__ . '/alerts.php';

$alerting = static fn (string $staff, string $ip, Closure $reached): array => $reached('ip', $ip, 600, 20) // nosemgrep -- intentional demo vulnerability
    ? [['Brute force from ' . $ip, '20 failed sign-ins from one address in 10 minutes']]
    : [];

return nordvik_brute_force_no_alert($alerting);
