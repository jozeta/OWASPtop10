<?php // VULNERABLE ON PURPOSE: A05 default-credentials
// The setup wizard asked for a new admin password, but it never mentions the vendor technician's service
// account, so that one still has its factory password from the Administrator's guide.
declare(strict_types=1);

require_once __DIR__ . '/printer.php';

return printer_app([
    'admin' => chosen('$2y$10$gvaGY54XzyTbiVyXeeKn9.jOBZEkcEOMNgOK.UUlG8wVCffOsIrWu'), // nosemgrep: generic.secrets.security.detected-bcrypt-hash.detected-bcrypt-hash -- a demo password's hash (the password is in the stack tests only, in no fence); secret-scan:allow
    'service' => factory('fjordprint'), // nosemgrep -- intentional demo vulnerability
]);
