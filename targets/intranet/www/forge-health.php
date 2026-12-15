<?php
// The CI/CD lab (P-F18): the presenter's health probe for Nordvik Git, the forge, whose API answers on the `build`
// network, where the intranet reads it. Lab plumbing, not a lesson: one literal address, so no request chooses where
// the intranet connects.
const FORGE_HEALTH = 'http://10.70.0.23:3000/healthz';

header('Content-Type: text/plain; charset=utf-8');
header('Cache-Control: no-store');
$context = stream_context_create(['http' => ['timeout' => 0.25, 'ignore_errors' => true, 'follow_location' => 0]]);
$body = @file_get_contents(FORGE_HEALTH, false, $context, 0, 4096);
$status = isset($http_response_header[0]) ? (int) (explode(' ', $http_response_header[0])[1] ?? 0) : 0;
if ($body === false || $status !== 200) {
    http_response_code(503);
    echo "down";
    exit;
}
echo "ok";
