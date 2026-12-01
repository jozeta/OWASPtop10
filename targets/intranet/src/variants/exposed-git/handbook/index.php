<?php
declare(strict_types=1);

// The staff handbook's front page.

require_once __DIR__ . '/lib.php';

$main = '<h1>Staff handbook</h1>
<p class="muted">How we work at Nordvik. Questions go to HR, extension 214.</p>
<ul class="handbook-chapters">
<li><strong>Working hours.</strong> Core hours are 9 to 15, with flexitime around them.</li>
<li><strong>Holidays.</strong> 25 days a year. Book the summer weeks by 31 March.</li>
<li><strong>Expenses.</strong> Receipts go into the expense app within 30 days.</li>
<li><a href="travel.php">Travel policy</a>: booking, classes of travel and the daily allowance.</li>
</ul>
<p class="muted">Editors: <a href="admin/">Handbook admin</a></p>';

handbook_page('Staff handbook', 'index.php', $main);
