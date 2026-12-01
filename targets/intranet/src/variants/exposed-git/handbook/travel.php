<?php
declare(strict_types=1);

// The travel policy.

require_once __DIR__ . '/lib.php';

$main = '<h1>Travel policy</h1>
<p class="muted">For every trip paid by Nordvik. <a href="index.php">Back to the handbook</a></p>
<ul class="handbook-chapters">
<li><strong>Booking.</strong> Book through the travel desk at least two weeks ahead.</li>
<li><strong>Train first.</strong> Take the train for trips under five hours; fly economy otherwise.</li>
<li><strong>Hotels.</strong> Up to 1 400 SEK a night in Stockholm, 1 200 SEK elsewhere.</li>
<li><strong>Daily allowance.</strong> 290 SEK a day in Sweden; abroad, the Swedish Tax Agency&#39;s rate.</li>
</ul>';

handbook_page('Travel policy', 'travel.php', $main);
