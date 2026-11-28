<?php // VULNERABLE ON PURPOSE: A01 path-traversal-filter
// Naive fix: strip `../` until none is left, so `....//` is gone too. But the name is still decoded
// once more after the filter, and `%2e%2e%2f` (what `%252e%252e%252f` is after the query parser) only
// becomes `../` then.
declare(strict_types=1);

require_once __DIR__ . '/runbooks.php';

return nordvik_read_runbook(static function (string $p): string {
    while (str_contains($p, '../')) {
        $p = str_replace('../', '', $p);
    }
    return rawurldecode($p); // nosemgrep -- intentional demo vulnerability
});
