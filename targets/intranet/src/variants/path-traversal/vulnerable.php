<?php // VULNERABLE ON PURPOSE: A01 path-traversal
// The name is joined onto the policies folder as it is, so `../` climbs out of it to any file.
declare(strict_types=1);

require_once __DIR__ . '/policies.php';

return nordvik_read_policy(
    static fn (string $doc): array => [NORDVIK_POLICIES . '/' . $doc, null], // nosemgrep -- intentional demo vulnerability
);
