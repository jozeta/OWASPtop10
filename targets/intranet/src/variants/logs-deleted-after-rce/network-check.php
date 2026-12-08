<?php // VULNERABLE ON PURPOSE: A09 logs-deleted-after-rce
// IT's Network check, replayed from A03's cmdi-append in all three modes (A09 R5, R11): the host is pasted into a shell
// command, so `;` runs a second command as www-data, the user that also owns Nordvik Ops · Logs' files. Blocking that is
// A03's lesson; this one is about where the log lives. Every check is logged before it runs (`INFO network: check
// from <ip> host=<host>`, escaped), to the local file always and to the mode's other sinks: a backup file on the same
// box (Naive), or the log store on another host, which only takes appends (Fixed). The mode files pass only `$sinks`,
// so the Fix diff is the sinks. Logging fails open: a broken sink never breaks the check.
declare(strict_types=1);

require_once __DIR__ . '/../cmdi-append/network.php';

/** The host as the line shows it: at most this many bytes, with its length and hash when cut, well inside LINE_MAX. */
const LDAR_HOST_SHOWN = 256;
/** The log store's answer to a read: 200 lines of at most 2 KiB, JSON-escaped, fit. */
const LDAR_READ_MAX = 1024 * 1024;
/** Seconds the intranet waits for the log store (connect and answer), so a stopped store never holds up a check. */
const LDAR_STORE_TIMEOUT = 1.0;
const LDAR_MISSING = 'The log file is missing. Showing the backup copy.';
const LDAR_UNREACHABLE = 'The log store is not reachable.';
const LDAR_LOST = 'The local log lost lines';

/** The host for the line: cut on a character boundary, with its length and a hash when it was cut. */
function ldar_shown(string $host): string
{
    $host = mb_scrub($host, 'UTF-8');
    if (strlen($host) <= LDAR_HOST_SHOWN) {
        return $host;
    }
    $kept = mb_strcut($host, 0, LDAR_HOST_SHOWN, 'UTF-8');
    return $kept . "\u{2026}(+" . (strlen($host) - strlen($kept)) . ' bytes, sha256:' . substr(hash('sha256', $host), 0, 8) . ')';
}

/** The log store's base URL (LOGSTORE_URL, `http://<address>:<port>`), or null when it is not set. */
function ldar_store_url(): ?string
{
    $url = getenv('LOGSTORE_URL');
    return is_string($url) && preg_match('#^http://\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$#D', $url) === 1 ? $url : null;
}

/**
 * One request to the log store for the scope: ['status' => HTTP status, 'body' => its answer], or null when it could not
 * be reached. No redirects, a bounded answer, LDAR_STORE_TIMEOUT for the connect and the answer.
 */
function ldar_store(string $method, string $scope, ?string $json = null): ?array
{
    $base = ldar_store_url();
    if ($base === null) {
        return null;
    }
    $http = ['method' => $method, 'timeout' => LDAR_STORE_TIMEOUT, 'ignore_errors' => true, 'follow_location' => 0];
    if ($json !== null) {
        $http['header'] = "Content-Type: application/json\r\n";
        $http['content'] = $json;
    }
    $answer = @file_get_contents($base . '/lines/' . nordvik_ops_checked($scope), false, stream_context_create(['http' => $http]), 0, LDAR_READ_MAX);
    if ($answer === false || !isset($http_response_header[0]) || preg_match('#^HTTP/\S+ (\d{3})#', $http_response_header[0], $m) !== 1) {
        return null;
    }
    return ['status' => (int) $m[1], 'body' => $answer];
}

/** Ships a line with the local line count after it was written. True when the store kept it. */
function ldar_ship(string $scope, string $line, int $seq): bool
{
    $answer = ldar_store('POST', $scope, json_encode(['line' => $line, 'seq' => $seq], JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
    return $answer !== null && $answer['status'] === 201;
}

/**
 * The store's copy of the scope: ['lines' => list<string>, 'last' => int, 'alerts' => list<array{time, title, detail}>],
 * or null when it can't be read.
 */
function ldar_store_view(string $scope): ?array
{
    $answer = ldar_store('GET', $scope);
    if ($answer === null || $answer['status'] !== 200) {
        return null;
    }
    $data = json_decode($answer['body'], true);
    if (!is_array($data) || !is_array($data['lines'] ?? null) || !is_int($data['last'] ?? null) || !is_array($data['alerts'] ?? null)) {
        return null;
    }
    $lines = array_values(array_filter($data['lines'], 'is_string'));
    $alerts = [];
    foreach ($data['alerts'] as $a) {
        if (is_array($a) && is_string($a['time'] ?? null) && is_string($a['title'] ?? null) && is_string($a['detail'] ?? null)) {
            $alerts[] = ['time' => $a['time'], 'title' => $a['title'], 'detail' => $a['detail']];
        }
    }
    return ['lines' => $lines, 'last' => $data['last'], 'alerts' => $alerts];
}

/** Reports a logging failure without failing the request: the PHP error log, and a note in the trace. */
function ldar_report(Request $req, string $what, Throwable $e): void
{
    error_log('logs-deleted-after-rce ' . $req->mode . ': ' . $what . ' failed: ' . $e->getMessage());
    nordvik_trace($req->variant, $req->mode, 'note', $what . ' failed: ' . get_class($e));
}

/**
 * Writes the line to the local log and the mode's other sinks: `backup` appends it to /tmp/ops/backup/<scope>.log too,
 * `ship` posts it to the log store with the local count (a failure is a `WARN ops: shipping failed` line, locally).
 * When the mode ships, the append and the post happen under one exclusive lock per scope, so lines reach the store in
 * the order of their counts: a later line can't arrive first and look like a lost one. The wait is bounded by the
 * store's timeout (LDAR_STORE_TIMEOUT) per check ahead.
 *
 * @param array{backup: bool, ship: bool} $sinks
 */
function ldar_log(Request $req, array $sinks, string $line): void
{
    if (!$sinks['ship']) {
        ldar_write($req, $sinks, $line);
        return;
    }
    try {
        // A lock file of its own (not the log, which `rm -f` may take away while it is held).
        $handle = fopen(nordvik_ops_file('locks', nordvik_ops_scope($req)), 'c');
    } catch (Throwable $e) {
        ldar_report($req, 'lock', $e);
        $handle = false;
    }
    if ($handle === false) {
        ldar_write($req, $sinks, $line);
        return;
    }
    try {
        flock($handle, LOCK_EX);
        ldar_write($req, $sinks, $line);
    } finally {
        flock($handle, LOCK_UN);
        fclose($handle);
    }
}

/** ldar_log's writes, in order: the local file, then the backup or the store. */
function ldar_write(Request $req, array $sinks, string $line): void
{
    $scope = nordvik_ops_scope($req);
    try {
        $count = nordvik_ops_append($scope, $line);
    } catch (Throwable $e) {
        ldar_report($req, 'log', $e);
        return;
    }
    if ($sinks['backup']) {
        try {
            nordvik_ops_rewrite(nordvik_ops_file('backup', $scope), NORDVIK_OPS_MAX_LINES, static function (array $lines) use ($line): array {
                $lines[] = nordvik_ops_bound(nordvik_ops_escape($line));
                return $lines;
            });
        } catch (Throwable $e) {
            ldar_report($req, 'backup', $e);
        }
    }
    if ($sinks['ship']) {
        try {
            $shipped = ldar_ship($scope, $line, $count);
        } catch (Throwable $e) {
            ldar_report($req, 'ship', $e);
            $shipped = false;
        }
        if (!$shipped) {
            try {
                nordvik_ops_append($scope, nordvik_ops_line('WARN', 'ops', 'shipping failed'));
            } catch (Throwable $e) {
                ldar_report($req, 'log', $e);
            }
        }
    }
}

/**
 * What IT's viewer shows for the mode. Only the log store's copy when the mode ships (with the store's alerts, and "The
 * local log lost lines" while the local file holds fewer lines than were shipped); the backup copy when the mode keeps
 * one and the log file is gone; else the local file.
 *
 * @param array{backup: bool, ship: bool} $sinks
 */
function ldar_view(Request $req, array $sinks): array
{
    $scope = nordvik_ops_scope($req);
    $local = nordvik_ops_view($scope);
    $logFile = nordvik_ops_file('log', $scope);
    if ($sinks['ship']) {
        $store = ldar_store_view($scope);
        if ($store === null) {
            return $local + ['notice' => LDAR_UNREACHABLE];
        }
        $alerts = $store['alerts'];
        $count = count(nordvik_ops_read($logFile));
        if ($count < $store['last']) {
            $alerts[] = ['time' => gmdate('H:i:s'), 'title' => LDAR_LOST, 'detail' => 'intranet: ' . $count . ' lines on the server, ' . $store['last'] . ' shipped'];
        }
        return ['lines' => array_slice($store['lines'], -NORDVIK_OPS_VIEW_LINES), 'alerts' => $alerts];
    }
    // The folder may exist (viewing makes it): only the file's absence counts.
    if ($sinks['backup'] && !is_file($logFile)) {
        $backup = nordvik_ops_read(nordvik_ops_file('backup', $scope));
        if ($backup !== []) {
            return ['lines' => array_slice($backup, -NORDVIK_OPS_VIEW_LINES), 'alerts' => $local['alerts'], 'notice' => LDAR_MISSING];
        }
    }
    return $local;
}

/**
 * The mode's whole handler: Nordvik Ops · Logs at `ops/logs`, and the Network check at `it/network`, which logs the
 * check to `$sinks` before it runs it.
 *
 * @param array{backup: bool, ship: bool} $sinks
 */
function nordvik_logs_deleted_after_rce(array $sinks): Closure
{
    if (!is_bool($sinks['backup'] ?? null) || !is_bool($sinks['ship'] ?? null) || count($sinks) !== 2) {
        throw new InvalidArgumentException('sinks must be [backup => bool, ship => bool]');
    }
    $view = static fn (Request $req): array => ldar_view($req, $sinks);
    return nordvik_ops_routes($view, static function (Request $req) use ($sinks): Response {
        if ($req->path !== CMDI_NETWORK_PATH) {
            return nordvik_not_found($req->base());
        }
        $host = cmdi_network_host($req);
        if (!is_string($host)) {
            return cmdi_network_page($req, null, null);
        }
        // Input hygiene, not the flaw: a NUL byte makes exec() throw, and the page would be a bare 500.
        if (str_contains($host, "\0")) {
            return cmdi_network_page($req, null, CMDI_NETWORK_FAILED);
        }
        // The trusted field first (T7-A1): the address, then the host as typed, last, so no host can put a source before it.
        ldar_log($req, $sinks, nordvik_ops_line('INFO', 'network', 'check from ' . nordvik_client_key($req, false) . ' host=' . ldar_shown($host)));
        $command = 'ping -c 2 -W 1 ' . $host . ' 2>&1'; // nosemgrep -- intentional demo vulnerability
        nordvik_trace($req->variant, $req->mode, 'shell', $command);
        $started = microtime(true);
        exec($command, $lines, $status); // nosemgrep: php.lang.security.exec-use.exec-use -- intentional demo vulnerability
        nordvik_trace_finished($req->variant, $req->mode, $started, $status);
        return cmdi_network_page($req, implode("\n", $lines), null);
    });
}
