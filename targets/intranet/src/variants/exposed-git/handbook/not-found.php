<?php
declare(strict_types=1);

// The handbook's "Page not found" (Apache's ErrorDocument 404 for the site).

require_once __DIR__ . '/lib.php';

// Absolute: under ErrorDocument this runs for the missing URL, which a relative link would resolve against.
$main = '<h1>Page not found</h1>
<p class="muted">The staff handbook has no such page.</p>
<p><a href="' . nordvik_e(handbook_base() . 'index.php') . '">Back to the handbook</a></p>';

handbook_page('Page not found', '', $main, null, 404);
