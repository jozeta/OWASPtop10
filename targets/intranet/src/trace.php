<?php
declare(strict_types=1);

// What the intranet tells the presenter's trace: the commands a mode runs, and notes.
// Fire and forget: never throws, never waits long, does nothing without TRACE_ENDPOINT.

const NORDVIK_TRACE_MAX_DETAIL = 4096;

/** The HTTP status of the last trace POST, or null when it got no answer (for the stack tests). */
function nordvik_trace_last_status(?int $set = null, bool $write = false): ?int
{
    static $last = null;
    if ($write) {
        $last = $set;
    }
    return $last;
}

/** UTF-16 code units, as the intake (JavaScript's `length`) counts them. */
function nordvik_trace_units(string $s): int
{
    return intdiv(strlen(mb_convert_encoding($s, 'UTF-16LE', 'UTF-8')), 2);
}

/** At most NORDVIK_TRACE_MAX_DETAIL units: longer text keeps its start and ends in an ellipsis. */
function nordvik_trace_cap(string $detail): string
{
    if (nordvik_trace_units($detail) <= NORDVIK_TRACE_MAX_DETAIL) {
        return $detail;
    }
    $cut = mb_substr($detail, 0, NORDVIK_TRACE_MAX_DETAIL - 1, 'UTF-8');
    while (nordvik_trace_units($cut) > NORDVIK_TRACE_MAX_DETAIL - 1) {
        $cut = mb_substr($cut, 0, -1, 'UTF-8');
    }
    return $cut . "\u{2026}";
}

function nordvik_trace(string $variant, string $mode, string $kind, string $detail): void
{
    nordvik_trace_last_status(null, true);
    try {
        $endpoint = getenv('TRACE_ENDPOINT');
        if ($endpoint === false || $endpoint === '') {
            return;
        }
        $detail = nordvik_trace_cap(mb_scrub($detail, 'UTF-8'));
        $body = json_encode(
            ['variant' => $variant, 'mode' => $mode, 'kind' => $kind, 'detail' => $detail, 'service' => 'intranet', 'at' => (int) floor(microtime(true) * 1000)],
            JSON_INVALID_UTF8_SUBSTITUTE | JSON_UNESCAPED_SLASHES,
        );
        if ($body === false) {
            return;
        }
        $context = stream_context_create(['http' => [
            'method' => 'POST',
            'header' => "Content-Type: application/json\r\n",
            'content' => $body,
            'timeout' => 0.5,
            'ignore_errors' => true,
        ]]);
        $answer = @file_get_contents($endpoint, false, $context);
        if ($answer !== false && isset($http_response_header[0]) && preg_match('#^HTTP/\S+ (\d{3})#', $http_response_header[0], $m) === 1) {
            nordvik_trace_last_status((int) $m[1], true);
        }
    } catch (\Throwable) {
        // tracing must never break the intranet
    }
}

/** How long a command took: `finished after 3.0 s (exit status 0)`, posted right after the process ended. */
function nordvik_trace_finished(string $variant, string $mode, float $started, int $status): void
{
    nordvik_trace($variant, $mode, 'shell', sprintf('finished after %.1f s (exit status %d)', max(0.0, microtime(true) - $started), $status));
}
