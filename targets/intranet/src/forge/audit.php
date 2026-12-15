<?php
declare(strict_types=1);

// IT → Audit log (P-F7): Nordvik Ops · Logs, the A09 viewer, at `ops/logs` under the lesson's mode, over the forge's
// audit lines and alerts for this repository (what the mode's `audit` wrote; the forge's store escapes and bounds every
// line). The viewer's own markup (ops-log.php) escapes every value again.

require_once __DIR__ . '/client.php';
require_once __DIR__ . '/../ops-log.php';

/** The viewer's lines (the last NORDVIK_OPS_VIEW_LINES) and alerts from the forge's API, or a notice when it is down. */
function forge_audit_view(Request $req): array
{
    $answer = forge_api($req, 'audit');
    if ($answer === null || $answer['data'] === null || $answer['status'] !== 200) {
        return ['lines' => [], 'alerts' => [], 'notice' => FORGE_DOWN];
    }
    $lines = array_values(array_filter($answer['data']['lines'] ?? [], 'is_string'));
    $alerts = [];
    foreach (forge_list($answer['data'], 'alerts') as $a) {
        $alerts[] = ['time' => forge_str($a, 'time'), 'title' => forge_str($a, 'title'), 'detail' => forge_str($a, 'detail')];
    }
    return ['lines' => array_slice($lines, -NORDVIK_OPS_VIEW_LINES), 'alerts' => $alerts];
}

function forge_audit_page(Request $req): Response
{
    return nordvik_ops_page($req, forge_audit_view($req), 'Nordvik Git');
}
