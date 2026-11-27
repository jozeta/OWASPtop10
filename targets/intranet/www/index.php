<?php
declare(strict_types=1);
$employees = require '/var/www/data/employees.php';
$e = static fn (string $s): string => htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
?>
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Intranet - Nordvik</title>
<link rel="stylesheet" href="/nordvik.css">
</head>
<body>
<header><a class="brand" href="/">Nordvik</a><span>Intranet</span></header>
<main>
<h1>Nordvik · Intranet</h1>
<p>Staff directory. Dial an extension from any office phone.</p>
<div class="table-wrap">
<table>
<thead><tr><th scope="col">Name</th><th scope="col">Title</th><th scope="col">Department</th><th scope="col">Extension</th></tr></thead>
<tbody>
<?php foreach ($employees as $p): ?>
<tr><td><?= $e($p['name']) ?></td><td><?= $e($p['title']) ?></td><td><?= $e($p['department']) ?></td><td><?= $e($p['ext']) ?></td></tr>
<?php endforeach; ?>
</tbody>
</table>
</div>
</main>
</body>
</html>
