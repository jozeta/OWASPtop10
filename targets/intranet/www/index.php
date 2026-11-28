<?php
declare(strict_types=1);

// The intranet's only page entry: Apache sends every path that isn't a file here (zz-nordvik.conf).
require '/var/www/src/app.php';

$response = nordvik_route((string) ($_SERVER['REQUEST_URI'] ?? '/'), (string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
http_response_code($response->status);
foreach ($response->headers as $name => $value) {
    header($name . ': ' . $value);
}
echo $response->body;
