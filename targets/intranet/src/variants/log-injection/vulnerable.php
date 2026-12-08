<?php // VULNERABLE ON PURPOSE: A09 log-injection
// The sign-in log is plain text, one event per line, and the staff ID goes into it as typed: a line break in the
// staff ID ends the line, and whatever follows it is a line of the attacker's own, a sign-in that never happened.
declare(strict_types=1);

require_once __DIR__ . '/sign-in-log.php';

$format = static fn (array $e): string => "{$e['time']} {$e['level']} sso: " . ($e['event'] === 'sso.failed' ? 'sign-in failed for ' : 'signed in: ') . "{$e['staff']} from {$e['ip']}"; // nosemgrep -- intentional demo vulnerability

return nordvik_log_injection($format);
