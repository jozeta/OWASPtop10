<?php
// A09 (R12): the presenter's health probe for the log store, which sits on the `oplog` network the presenter cannot
// reach. Lab plumbing, not a lesson: one literal address, so no request chooses where the intranet connects.
const LOGSTORE_HEALTH = 'http://10.72.0.10:4500/healthz';

header('Content-Type: text/plain; charset=utf-8');
header('Cache-Control: no-store');
$context = stream_context_create(['http' => ['timeout' => 0.25, 'ignore_errors' => true, 'follow_location' => 0]]);
$body = @file_get_contents(LOGSTORE_HEALTH, false, $context, 0, 4096);
$status = isset($http_response_header[0]) ? (int) (explode(' ', $http_response_header[0])[1] ?? 0) : 0;
if ($body === false || $status !== 200) {
    http_response_code(503);
    echo "down";
    exit;
}
echo "ok";
