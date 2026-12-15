<?php
declare(strict_types=1);

// The intranet's only page entry: Apache sends every path that isn't a file here (zz-nordvik.conf).
require '/var/www/src/app.php';

$response = nordvik_route((string) ($_SERVER['REQUEST_URI'] ?? '/'), (string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
// A page that sends its own policy, frame-ancestors included (the CI/CD lab's Service status), replaces Apache's
// frame-ancestors-only header instead of being sent beside it (zz-nordvik.conf).
if (str_contains($response->headers['Content-Security-Policy'] ?? '', 'frame-ancestors ')) {
    apache_setenv('NORDVIK_OWN_CSP', '1');
}
http_response_code($response->status);
foreach ($response->headers as $name => $value) {
    header($name . ': ' . $value);
}
echo $response->body;
