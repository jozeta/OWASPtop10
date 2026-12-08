<?php
declare(strict_types=1);

// A09 brute-force-no-alert: the staff sign-in (sso.php's handler, A07's code) with a sign-in log and the mode's alert
// rules. Safe plumbing, the same in every mode: no throttle (stopping guesses is A07's lesson), a failure line and a
// sign-in line written by nordvik_ops_line (escaped, bounded), and after each failure the mode's `$alerting`, whose
// alerts go to the scope's Alerts list. The viewer (`ops/logs`) sits in front of the sign-in, like IT's other tools on
// the office network. Logging never breaks the sign-in: a log or counter that can't be written is reported (the PHP
// error log and the trace) and the sign-in answers as usual.

/** How much of an attacker-typed value a line or an alert title keeps. */
const NORDVIK_BRUTE_FORCE_SHOWN = 256;

/**
 * `$text` cut to NORDVIK_BRUTE_FORCE_SHOWN bytes on a character boundary; a cut one says how much was left out and
 * gives a hash of the whole value. So a long staff ID can't push the line's `from <ip>` past the line limit.
 */
function nordvik_brute_force_shown(string $text): string
{
    $text = mb_scrub($text, 'UTF-8');
    if (strlen($text) <= NORDVIK_BRUTE_FORCE_SHOWN) {
        return $text;
    }
    $kept = mb_strcut($text, 0, NORDVIK_BRUTE_FORCE_SHOWN, 'UTF-8');
    return $kept . "\u{2026}(+" . (strlen($text) - strlen($kept)) . ' bytes, sha256:' . substr(hash('sha256', $text), 0, 8) . ')';
}

/** Reports a logging failure without failing the request: the PHP error log, and a note in the trace. */
function nordvik_brute_force_report(Request $req, string $what, Throwable $e): void
{
    error_log('brute-force-no-alert ' . $req->mode . ': ' . $what . ' failed: ' . $e->getMessage());
    nordvik_trace($req->variant, $req->mode, 'note', $what . ' failed: ' . get_class($e));
}

/**
 * The mode's whole handler. `$alerting(string $staff, string $ip, Closure $reached): list<array{string, string}>` runs
 * after every failed sign-in and returns the alerts it raises, each `[title, detail]`. `$reached(string $rule, string
 * $key, int $windowSeconds, int $threshold): bool` records this failure for `$key` under the mode's own `$rule` and is
 * true when the key's failures in the window reach the threshold and the rule hasn't alerted for that key in the last
 * window: so each rule alerts at most once per key and window, however many guesses arrive at once (both counts are
 * taken under the counter's lock) and however often a slow, steady attack brings the count back to the threshold. The
 * counters are sso.php's (bounded: hashed keys, 500 non-staff keys, 50 times each), one file per mode and rule. A
 * counter that can't be written is reported and counts as not reached.
 *
 * @param Closure(string, string, Closure): list<array{string, string}> $alerting
 * @return Closure(Request): Response
 */
function nordvik_brute_force_no_alert(Closure $alerting): Closure
{
    $never = static fn (Request $req, string $staff): ?Response => null;
    $failed = static function (Request $req, string $staff) use ($alerting): void {
        $ip = nordvik_client_key($req, false);
        try {
            $scope = nordvik_ops_scope($req);
            nordvik_ops_append($scope, nordvik_ops_line('WARN', 'sso', 'sign-in failed for ' . nordvik_brute_force_shown($staff) . ' from ' . $ip));
        } catch (Throwable $e) {
            nordvik_brute_force_report($req, 'log', $e);
        }
        $reached = static function (string $rule, string $key, int $windowSeconds, int $threshold) use ($req): bool {
            $scope = $req->variant . '-' . $req->mode . '-' . $rule;
            try {
                return nordvik_counter_add($scope, $key, $windowSeconds) === $threshold
                    && nordvik_counter_reserve($scope . '-alerted', $key, $windowSeconds, 1) !== null;
            } catch (Throwable $e) {
                nordvik_brute_force_report($req, 'counter ' . $rule, $e);
                return false;
            }
        };
        try {
            foreach ($alerting($staff, $ip, $reached) as [$title, $detail]) {
                nordvik_ops_alert(nordvik_ops_scope($req), nordvik_brute_force_shown($title), $detail);
            }
        } catch (Throwable $e) {
            nordvik_brute_force_report($req, 'alert', $e);
        }
    };
    $passed = static function (Request $req, string $staff): void {
        try {
            nordvik_ops_append(nordvik_ops_scope($req), nordvik_ops_line('INFO', 'sso', 'signed in: ' . nordvik_brute_force_shown($staff) . ' from ' . nordvik_client_key($req, false)));
        } catch (Throwable $e) {
            nordvik_brute_force_report($req, 'log', $e);
        }
    };
    $view = static fn (Request $req): array => nordvik_ops_view(nordvik_ops_scope($req));

    return nordvik_ops_routes($view, nordvik_sso_handler($never, $failed, $passed));
}
