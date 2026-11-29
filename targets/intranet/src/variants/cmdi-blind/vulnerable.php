<?php // VULNERABLE ON PURPOSE: A03 cmdi-blind
// The label is pasted into a shell command. The page never shows the command's output, but `;` still
// runs a second command: the attacker learns by how long the page takes, or by what the server calls.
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
    // Input hygiene, not the flaw: a NUL byte makes exec() throw, and the page would be a bare 500.
    if ($label === null || str_contains($label, "\0")) {
        return cmdi_archive_page($req, null, CMDI_ARCHIVE_FAILED);
    }
    $command = 'mkdir -p /tmp/archives && tar -czf /tmp/archives/' . $label . '.tar.gz -C /var/www/data/invoices ' . $month; // nosemgrep -- intentional demo vulnerability
    nordvik_trace($req->variant, $req->mode, 'shell', $command);
    $started = microtime(true);
    exec($command, $out, $status); // nosemgrep: php.lang.security.exec-use.exec-use -- intentional demo vulnerability
    nordvik_trace_finished($req->variant, $req->mode, $started, $status);
    return cmdi_archive_done($req, $label, $status);
};
