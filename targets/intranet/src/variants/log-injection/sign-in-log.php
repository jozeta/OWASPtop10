<?php
declare(strict_types=1);

// A09 log-injection: the staff sign-in (sso.php's handler, A07's code) with a sign-in log. Safe plumbing, the same in
// every mode: no throttle (guessing is A07's lesson), and after each sign-in the event goes to the mode's `$format`,
// whose line is appended as it is (nordvik_ops_append_raw: bounded, never escaped), because how a mode writes that line
// is the lesson. The viewer (`ops/logs`) sits in front of the sign-in, like IT's other tools on the office network.

/**
 * The mode's whole handler. `$format(array $e): string` gets the event, its server-made fields first:
 * ['time' => ISO-8601 UTC, 'level' => 'WARN'|'INFO', 'event' => 'sso.failed'|'sso.signed_in', 'ip' => REMOTE_ADDR,
 * 'staff' => the staff ID as typed].
 *
 * @param Closure(array): string $format
 * @return Closure(Request): Response
 */
function nordvik_log_injection(Closure $format): Closure
{
    $log = static function (Request $req, string $event, string $staff) use ($format): void {
        $e = [
            'time' => gmdate('Y-m-d\TH:i:s\Z'),
            'level' => $event === 'sso.failed' ? 'WARN' : 'INFO',
            'event' => $event,
            'ip' => nordvik_client_key($req, false),
            'staff' => $staff,
        ];
        nordvik_ops_append_raw(nordvik_ops_scope($req), $format($e));
    };
    $never = static fn (Request $req, string $staff): ?Response => null;
    $failed = static fn (Request $req, string $staff) => $log($req, 'sso.failed', $staff);
    $passed = static fn (Request $req, string $staff) => $log($req, 'sso.signed_in', $staff);
    $view = static fn (Request $req): array => nordvik_ops_view(nordvik_ops_scope($req));

    return nordvik_ops_routes($view, nordvik_sso_handler($never, $failed, $passed));
}
