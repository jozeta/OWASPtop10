<?php
// Fixed: the label must be letters, digits, - and _, the month one on file, and tar runs from an
// argument list without a shell, so nothing in the label is ever read as shell syntax.
declare(strict_types=1);

require_once __DIR__ . '/archive.php';

return static function (Request $req): Response {
    if ($req->path === CMDI_ARCHIVE_DOWNLOAD_PATH) {
        return cmdi_archive_download($req);
    }
    if ($req->path !== CMDI_ARCHIVE_PATH) {
        return nordvik_not_found($req->base());
    }
    if ($req->method !== 'POST') {
        return cmdi_archive_page($req, null, null);
    }
    $month = cmdi_archive_field($req, 'month');
    $label = cmdi_archive_field($req, 'label');
    if (!cmdi_archive_month_ok($month)) {
        return cmdi_archive_page($req, null, CMDI_ARCHIVE_MONTH_REFUSED);
    }
    // D: `$` is the very end, not "before a final line break".
    if ($label === null || !preg_match('/^[A-Za-z0-9_-]{1,40}$/D', $label)) {
        nordvik_trace($req->variant, $req->mode, 'note', 'label refused: ' . ($label ?? '(not text)'));
        return cmdi_archive_page($req, null, 'Use letters, digits, - and _ in the label.');
    }
    if (!is_dir(CMDI_ARCHIVE_DIR) && !mkdir(CMDI_ARCHIVE_DIR, 0755, true) && !is_dir(CMDI_ARCHIVE_DIR)) {
        return cmdi_archive_page($req, null, CMDI_ARCHIVE_FAILED);
    }
    $argv = ['tar', '-czf', "/tmp/archives/$label.tar.gz", '-C', '/var/www/data/invoices', $month];
    nordvik_trace($req->variant, $req->mode, 'shell', implode(' ', $argv) . ' (no shell)');
    $started = microtime(true);
    $process = proc_open($argv, [0 => ['file', '/dev/null', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes); // nosemgrep: php.lang.security.exec-use.exec-use -- an argument list, no shell, and the label and month are allowlisted above
    $status = $process === false ? -1 : proc_close($process);
    nordvik_trace_finished($req->variant, $req->mode, $started, $status);
    return cmdi_archive_done($req, $label, $status);
};
