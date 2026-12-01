<?php // VULNERABLE ON PURPOSE: A05 default-credentials
// The print server runs as the installer left it: both factory accounts, with the passwords the vendor's
// own Administrator's guide prints for anyone to read.
declare(strict_types=1);

require_once __DIR__ . '/printer.php';

return printer_app([
    'admin' => factory('admin'), // nosemgrep -- intentional demo vulnerability
    'service' => factory('fjordprint'), // nosemgrep -- intentional demo vulnerability
]);
