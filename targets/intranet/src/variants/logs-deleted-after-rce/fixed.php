<?php
// Fixed: every line is also shipped, before the check runs, to the log store on another host, which only takes appends;
// a command on the intranet can still erase the local file, but not the shipped copy, and the gap raises an alert.
declare(strict_types=1);

require_once __DIR__ . '/network-check.php';

$sinks = ['backup' => false, 'ship' => true];

return nordvik_logs_deleted_after_rce($sinks);
