<?php // VULNERABLE ON PURPOSE: A01 path-traversal-filter
// After the pentest: strip `../` from the name. str_replace makes one pass, so `....//` becomes `../`.
// The links are double-encoded, so the name is decoded once more after the filter.
declare(strict_types=1);

require_once __DIR__ . '/runbooks.php';

return nordvik_read_runbook(
    static fn (string $p): string => rawurldecode(str_replace('../', '', $p)), // nosemgrep -- intentional demo vulnerability
);
