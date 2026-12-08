<?php // VULNERABLE ON PURPOSE: A09 logs-deleted-after-rce
// The only log is a file on the intranet itself, owned by the user Network check's commands run as: `rm -f` erases it.
declare(strict_types=1);

require_once __DIR__ . '/network-check.php';

$sinks = ['backup' => false, 'ship' => false]; // nosemgrep -- intentional demo vulnerability

return nordvik_logs_deleted_after_rce($sinks);
