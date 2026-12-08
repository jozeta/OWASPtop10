<?php
declare(strict_types=1);

// A09 brute-force-no-alert: the staff sign-in (sso.php's handler, A07's code) with a sign-in log and the mode's alert
// rules. Safe plumbing, the same in every mode: no throttle (stopping guesses is A07's lesson), a failure line and a
// sign-in line written by nordvik_ops_line (escaped, bounded), and after each failure the mode's `$alerting`, whose
// alerts go to the scope's Alerts list. The viewer (`ops/logs`) sits in front of the sign-in, like IT's other tools on
// the office network.

/**
 * The mode's whole handler. `$alerting(string $staff, string $ip, Closure $count): list<array{string, string}>` runs
 * after every failed sign-in and returns the alerts it raises, each `[title, detail]`. `$count(string $rule, string
 * $key, int $windowSeconds): int` records this failure for `$key` under the mode's own `$rule` and returns the key's
 * failures in the window, this one included, counted under the counter's lock: so a rule that alerts when the count
 * is exactly its threshold alerts once per key and window, however many guesses arrive at once. The counters are
 * sso.php's (bounded: hashed keys, 500 non-staff keys, 50 times each), one file per mode and rule.
 *
 * @param Closure(string, string, Closure): list<array{string, string}> $alerting
 * @return Closure(Request): Response
 */
function nordvik_brute_force_no_alert(Closure $alerting): Closure
{
    $never = static fn (Request $req, string $staff): ?Response => null;
    $failed = static function (Request $req, string $staff) use ($alerting): void {
        $scope = nordvik_ops_scope($req);
        $ip = nordvik_client_key($req, false);
        nordvik_ops_append($scope, nordvik_ops_line('WARN', 'sso', 'sign-in failed for ' . $staff . ' from ' . $ip));
        $count = static fn (string $rule, string $key, int $windowSeconds): int => nordvik_counter_add($req->variant . '-' . $req->mode . '-' . $rule, $key, $windowSeconds);
        foreach ($alerting($staff, $ip, $count) as [$title, $detail]) {
            nordvik_ops_alert($scope, $title, $detail);
        }
    };
    $passed = static fn (Request $req, string $staff) => nordvik_ops_append(
        nordvik_ops_scope($req),
        nordvik_ops_line('INFO', 'sso', 'signed in: ' . $staff . ' from ' . nordvik_client_key($req, false)),
    );
    $view = static fn (Request $req): array => nordvik_ops_view(nordvik_ops_scope($req));

    return nordvik_ops_routes($view, nordvik_sso_handler($never, $failed, $passed));
}
