<?php
declare(strict_types=1);

// IT → Pipelines: the repository's pipeline runs, newest first, and one run's whole log (`it/pipelines/<n>`, or
// `it/pipelines/latest` for the newest). The Deploy page's pattern: the log is the build server's output as the forge
// kept it, every character escaped, in one pre.

require_once __DIR__ . '/client.php';

const FORGE_PIPELINES_PATH = 'it/pipelines';

const FORGE_STATUS_LABELS = ['running' => 'Running', 'succeeded' => 'Passed', 'failed' => 'Failed', 'stopped' => 'Stopped', 'error' => 'Error'];

function forge_status_label(string $status): string
{
    return FORGE_STATUS_LABELS[$status] ?? 'Unknown';
}

function forge_pipelines_page(Request $req): Response
{
    $answer = forge_api($req, 'pipelines');
    if ($answer === null || $answer['data'] === null) {
        return forge_down_page($req, 'Pipelines', FORGE_PIPELINES_PATH);
    }
    $runs = array_reverse(forge_list($answer['data'], 'pipelines'));
    $main = '<h1>Pipelines</h1>
<p class="muted">Every push to ' . nordvik_e(FORGE_REPO_NAME) . ' runs its pipeline (<code>.nordvik-ci.json</code>) on the build server.</p>';
    if ($runs === []) {
        return forge_page($req, 'Pipelines', FORGE_PIPELINES_PATH, $main . '<p class="muted">No pipelines yet.</p>');
    }
    $rows = '';
    foreach ($runs as $r) {
        $id = $r['id'] ?? null;
        if (!is_int($id)) {
            continue;
        }
        $status = forge_str($r, 'status');
        $event = forge_str($r, 'event') === 'pull_request' ? 'Pull request' : 'Push';
        $rows .= '<tr><td><a href="' . nordvik_e($req->base() . FORGE_PIPELINES_PATH . '/' . $id) . '">#' . $id . '</a></td>'
            . '<td><span class="run-status run-' . nordvik_e(array_key_exists($status, FORGE_STATUS_LABELS) ? $status : 'unknown') . '">' . nordvik_e(forge_status_label($status)) . '</span></td>'
            . '<td><code>' . nordvik_e(forge_ref_name(forge_str($r, 'ref'))) . '</code></td><td><code>' . nordvik_e(forge_short(forge_str($r, 'sha'))) . '</code></td>'
            . '<td>' . nordvik_e($event) . '</td><td>' . nordvik_e(forge_str($r, 'actor')) . '</td><td>' . nordvik_e(forge_when(forge_str($r, 'started'))) . '</td></tr>';
    }
    $main .= '<table class="forge-table"><caption>Pipeline runs, newest first</caption><thead><tr><th scope="col">Run</th><th scope="col">Status</th><th scope="col">Ref</th><th scope="col">Commit</th><th scope="col">Trigger</th><th scope="col">By</th><th scope="col">Started</th></tr></thead><tbody>' . $rows . '</tbody></table>';
    return forge_page($req, 'Pipelines', FORGE_PIPELINES_PATH, $main);
}

/** One run's page; `$which` is its number or `latest`. */
function forge_pipeline_page(Request $req, string $which): Response
{
    if ($which === 'latest') {
        $list = forge_api($req, 'pipelines');
        if ($list === null || $list['status'] !== 200 || $list['data'] === null) {
            return forge_down_page($req, 'Pipeline', FORGE_PIPELINES_PATH);
        }
        $runs = forge_list($list['data'], 'pipelines');
        $last = $runs === [] ? null : ($runs[count($runs) - 1]['id'] ?? null);
        if (!is_int($last)) {
            return forge_page($req, 'Pipeline', FORGE_PIPELINES_PATH, '<h1>Pipeline</h1><p class="muted">No pipelines yet.</p>');
        }
        $which = (string) $last;
    }
    $answer = forge_api($req, 'pipelines/' . $which);
    if ($answer !== null && $answer['status'] === 404) {
        return forge_page($req, 'Pipeline', FORGE_PIPELINES_PATH, '<h1>Pipeline #' . nordvik_e($which) . '</h1><p class="muted">There is no such pipeline.</p>', 404);
    }
    // Any other answer than the pipeline (a 500, a 503, a body that isn't one) is the git server failing, not a
    // pipeline that doesn't exist.
    $run = $answer !== null && $answer['status'] === 200 && is_array($answer['data']['pipeline'] ?? null) ? $answer['data']['pipeline'] : null;
    if ($run === null) {
        return forge_down_page($req, 'Pipeline', FORGE_PIPELINES_PATH);
    }
    $status = forge_str($run, 'status');
    $event = forge_str($run, 'event') === 'pull_request' ? 'pull request' : 'push';
    $main = '<h1>Pipeline #' . nordvik_e($which) . ' · <span class="run-status run-' . nordvik_e(array_key_exists($status, FORGE_STATUS_LABELS) ? $status : 'unknown') . '">' . nordvik_e(forge_status_label($status)) . '</span></h1>
<p class="log-head"><code>' . nordvik_e(forge_ref_name(forge_str($run, 'ref'))) . '</code> at <code>' . nordvik_e(forge_short(forge_str($run, 'sha'))) . '</code> · ' . nordvik_e($event) . ' by ' . nordvik_e(forge_str($run, 'actor'))
        . ' · <a href="' . nordvik_e($req->base() . FORGE_PIPELINES_PATH) . '">All pipelines</a></p>
<pre class="output whole-log" role="region" aria-label="Pipeline log" tabindex="0">' . nordvik_e(rtrim(forge_str($run, 'log'), "\n")) . '</pre>';
    return forge_page($req, 'Pipeline #' . $which, FORGE_PIPELINES_PATH, $main);
}
