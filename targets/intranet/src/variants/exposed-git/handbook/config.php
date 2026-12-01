<?php
// Handbook settings. The editor's password hash is kept on the server, outside the repository:
// one entry per copy of the site, named by its folder.
$editors = require '/var/www/data/handbook-editors.php';

return [
    'admin_user' => 'handbook',
    'admin_hash' => $editors[basename(__DIR__)] ?? '',
];
