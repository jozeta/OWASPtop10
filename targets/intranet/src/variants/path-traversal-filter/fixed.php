<?php
// Fixed: decode first, then validate what will be opened. Only the file name counts, it must be one of
// the runbooks in the folder, and the resolved path must still be inside that folder and not a symlink.
// Anything else is "We couldn't find that runbook."
declare(strict_types=1);

require_once __DIR__ . '/runbooks.php';

return nordvik_read_runbook(static function (string $p): ?string {
    $name = basename(rawurldecode($p));
    $known = array_diff(scandir(NORDVIK_RUNBOOKS) ?: [], ['.', '..']);
    if (!in_array($name, $known, true)) {
        return null;
    }
    $path = NORDVIK_RUNBOOKS . '/' . $name;
    $real = realpath($path);
    if (is_link($path) || $real === false || !str_starts_with($real, NORDVIK_RUNBOOKS . '/')) {
        return null;
    }
    return $name;
});
