<?php
// A08 (F3): the presenter's health probe for the two services on the `build` network, which it cannot reach
// itself: the internal npm registry and the build server. Lab plumbing, not a lesson: the service is one of two
// names, each mapped to a literal address, so no request chooses where the intranet connects.
const BUILD_HEALTH = [
    'registry' => 'http://10.70.0.20:4873/-/ping',
    'builder' => 'http://10.70.0.10:4200/healthz',
];

header('Content-Type: text/plain; charset=utf-8');
header('Cache-Control: no-store');
$service = $_GET['service'] ?? '';
if (!is_string($service) || !array_key_exists($service, BUILD_HEALTH)) {
    http_response_code(404);
    echo "unknown service";
    exit;
}
$context = stream_context_create(['http' => ['timeout' => 0.25, 'ignore_errors' => true, 'follow_location' => 0]]);
$body = @file_get_contents(BUILD_HEALTH[$service], false, $context, 0, 4096);
$status = isset($http_response_header[0]) ? (int) (explode(' ', $http_response_header[0])[1] ?? 0) : 0;
if ($body === false || $status !== 200) {
    http_response_code(503);
    echo "down";
    exit;
}
echo "ok";
