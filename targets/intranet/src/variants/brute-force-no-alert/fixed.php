<?php
// Fixed: two rules over the same failures. Five for one account in 15 minutes is a brute force against that account,
// wherever the guesses come from; ten across all accounts in 5 minutes is a spray, or anything else out of the
// ordinary. Each rule alerts when its count reaches the threshold, counted under the counter's lock, so once per key
// and window however many guesses arrive at once.
declare(strict_types=1);

require_once __DIR__ . '/alerts.php';

$alerting = static function (string $staff, string $ip, Closure $count): array {
    $alerts = [];
    $account = strtolower($staff);
    if ($count('account', $account, 900) === 5) {
        $alerts[] = ['Brute force against ' . $account, '5 failed sign-ins for one account in 15 minutes'];
    }
    if ($count('all', 'all', 300) === 10) {
        $alerts[] = ['Unusual sign-in failures', '10 failed sign-ins across all accounts in 5 minutes'];
    }
    return $alerts;
};

return nordvik_brute_force_no_alert($alerting);
