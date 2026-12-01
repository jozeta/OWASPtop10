<?php
// Fixed: no built-in accounts. Setup created a named account for each administrator, with the password that
// person chose; the vendor's admin and service accounts are disabled, so their factory passwords open nothing.
declare(strict_types=1);

require_once __DIR__ . '/printer.php';

return printer_app([
    'henrik.dahl' => chosen('$2y$10$sHuStZz38PQqZfnQh1LiLucr86iYq3ixh9EW95gmqiU8pm6YYr3k6'), // nosemgrep: generic.secrets.security.detected-bcrypt-hash.detected-bcrypt-hash -- a demo password's hash (the password is in the stack tests only, in no fence); secret-scan:allow
]);
