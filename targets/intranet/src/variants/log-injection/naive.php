<?php // VULNERABLE ON PURPOSE: A09 log-injection
// Naive fix: the staff ID loses its "\n" before it goes into the line. Bypass: a "\r" is a line break too, to the
// browser that shows the log (HTML reads a lone CR as one) and to a terminal, so the forged line stands on its own again.
declare(strict_types=1);

require_once __DIR__ . '/sign-in-log.php';

$format = static fn (array $e): string => "{$e['time']} {$e['level']} sso: " . ($e['event'] === 'sso.failed' ? 'sign-in failed for ' : 'signed in: ') . str_replace("\n", '', $e['staff']) . " from {$e['ip']}"; // nosemgrep -- intentional demo vulnerability

return nordvik_log_injection($format);
