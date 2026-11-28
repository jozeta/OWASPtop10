<?php
// Fixed: the name must be one of the files in the policies folder, and the resolved path must still be
// inside that folder and not a symlink. Anything else is "We couldn't find that document."
declare(strict_types=1);

require_once __DIR__ . '/policies.php';

return nordvik_read_policy(static function (string $doc): array {
    $name = basename($doc);
    $known = array_diff(scandir(NORDVIK_POLICIES) ?: [], ['.', '..']);
    if (!in_array($name, $known, true)) {
        return [null, null];
    }
    $path = NORDVIK_POLICIES . '/' . $name;
    $real = realpath($path);
    if (is_link($path) || $real === false || !str_starts_with($real, NORDVIK_POLICIES . '/')) {
        return [null, null];
    }
    return [$real, null];
});
