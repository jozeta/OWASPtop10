<?php
// Fixed: the host must look like a host name or an IPv4 address, and ping runs from an argument
// list without a shell, so nothing in the host is ever read as shell syntax.
declare(strict_types=1);

require_once __DIR__ . '/network.php';

return static function (Request $req): Response {
    if ($req->path !== CMDI_NETWORK_PATH) {
        return nordvik_not_found($req->base());
    }
    $host = cmdi_network_host($req);
    if ($host === null) {
        return cmdi_network_page($req, null, null);
    }
    // D: `$` is the very end, not "before a final line break".
    if (!is_string($host) || !preg_match('/^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/D', $host)) {
        nordvik_trace($req->variant, $req->mode, 'note', 'host refused: ' . (is_string($host) ? $host : '(not text)'));
        return cmdi_network_page($req, null, 'Enter a host name or an IPv4 address.');
    }
    $argv = ['ping', '-c', '2', '-W', '1', '--', $host];
    nordvik_trace($req->variant, $req->mode, 'shell', implode(' ', $argv) . ' (no shell)');
    // nosemgrep: php.lang.security.exec-use.exec-use -- an argument list, no shell, and the host is allowlisted above
    $started = microtime(true);
    $process = proc_open($argv, [0 => ['file', '/dev/null', 'r'], 1 => ['pipe', 'w'], 2 => ['redirect', 1]], $pipes);
    if ($process === false) {
        return cmdi_network_page($req, null, 'The network check is not available right now.');
    }
    $output = stream_get_contents($pipes[1]);
    fclose($pipes[1]);
    $status = proc_close($process);
    nordvik_trace_finished($req->variant, $req->mode, $started, $status);
    return cmdi_network_page($req, is_string($output) ? $output : '', null);
};
