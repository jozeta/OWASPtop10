<?php // VULNERABLE ON PURPOSE: A03 cmdi-append
// Naive fix: it refuses `;`, `&` and `|`, but a newline also ends a command and `$( )` still runs one.
declare(strict_types=1);

require_once __DIR__ . '/network.php';

return static function (Request $req): Response {
    if ($req->path !== CMDI_NETWORK_PATH) {
        return nordvik_not_found($req->base());
    }
    $host = cmdi_network_host($req);
    if (!is_string($host)) {
        return cmdi_network_page($req, null, null);
    }
    // Input hygiene, not the flaw: a NUL byte makes shell_exec() throw, and the page would be a bare 500.
    if (str_contains($host, "\0")) {
        return cmdi_network_page($req, null, CMDI_NETWORK_FAILED);
    }
    if (preg_match('/[;&|]/', $host)) {
        nordvik_trace($req->variant, $req->mode, 'note', 'host refused: ' . $host);
        return cmdi_network_page($req, null, "That host name contains characters we don't allow.");
    }
    $command = 'ping -c 2 -W 1 ' . $host . ' 2>&1'; // nosemgrep -- intentional demo vulnerability
    nordvik_trace($req->variant, $req->mode, 'shell', $command);
    $started = microtime(true);
    exec($command, $lines, $status); // nosemgrep: php.lang.security.exec-use.exec-use -- intentional demo vulnerability
    nordvik_trace_finished($req->variant, $req->mode, $started, $status);
    return cmdi_network_page($req, implode("\n", $lines), null);
};
