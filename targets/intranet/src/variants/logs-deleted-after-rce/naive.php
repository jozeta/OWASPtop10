<?php // VULNERABLE ON PURPOSE: A09 logs-deleted-after-rce
// Naive fix: a backup copy of the log, but on the same box and writable by the same user: `ls` finds it, `rm -f` takes both.
declare(strict_types=1);

require_once __DIR__ . '/network-check.php';

$sinks = ['backup' => true, 'ship' => false]; // nosemgrep -- intentional demo vulnerability

return nordvik_logs_deleted_after_rce($sinks);
