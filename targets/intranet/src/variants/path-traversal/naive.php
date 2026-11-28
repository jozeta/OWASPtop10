<?php // VULNERABLE ON PURPOSE: A01 path-traversal
// Naive fix: only names that end in `.txt`. That stops /etc/passwd, but `../` still climbs out of the
// folder, and HR's restricted folder next door is full of .txt files.
declare(strict_types=1);

require_once __DIR__ . '/policies.php';

return nordvik_read_policy(
    static fn (string $doc): array => str_ends_with($doc, '.txt') // nosemgrep -- intentional demo vulnerability
        ? [NORDVIK_POLICIES . '/' . $doc, null] // nosemgrep -- intentional demo vulnerability
        : [null, 'Only policy documents (.txt) can be opened.'],
);
