<?php
// Fixed: each event is one JSON object, the server's own fields first and the typed staff ID last. json_encode escapes
// every control character ("\n", "\r", and U+2028, U+2029 as \u2028, \u2029), a quote and a backslash, so no value can
// end its record or pass for another field. The staff ID is cut to 256 bytes, and a cut one says so: how much was left
// out and a hash of the whole value. Then a record always fits the log's line limit and stays valid JSON.
declare(strict_types=1);

require_once __DIR__ . '/sign-in-log.php';

$format = static function (array $e): string {
    $staff = mb_scrub($e['staff'], 'UTF-8');
    $e['staff'] = mb_strcut($staff, 0, 256, 'UTF-8');
    if (strlen($staff) > 256) {
        $e['staff_cut'] = '+' . (strlen($staff) - strlen($e['staff'])) . ' bytes, sha256:' . substr(hash('sha256', $staff), 0, 8);
    }
    return json_encode($e, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES);
};

return nordvik_log_injection($format);
