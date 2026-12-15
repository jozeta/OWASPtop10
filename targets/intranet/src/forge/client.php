<?php
declare(strict_types=1);

// The CI/CD lab's IT pages (P-F13): Nordvik Git as IT sees it on the intranet. The same safe pages in every mode of
// every CI/CD lesson; what a lesson teaches is the forge's mode file (targets/forge/src/variants/<lesson>), which the
// pages only show. This file reads the forge's read-only API on the `build` network (FORGE_URL) and draws what every
// page shares: the sub-navigation between Code, Pipelines, Audit log and Service status, and the page around them.
// Everything the API answers came from a push (branch names, commit subjects, logs, a release), so all of it is
// untrusted: every value goes through nordvik_e, nothing is ever inserted as markup, and a release's HTML is sanitised
// (status.php).

require_once __DIR__ . '/../layout.php';

const FORGE_DOWN = 'The git server is not running.';
/** A pipeline's log is at most 256 KiB; JSON may escape it to several times that. */
const FORGE_ANSWER_MAX = 2 * 1024 * 1024;
/** The forge's git face, where staff clone and push (the attacker box too: it is on the office network). */
const FORGE_GIT = 'http://10.68.0.23:3000';
/** The repository each CI/CD lesson's mode holds, as IT names it. */
const FORGE_REPO_NAME = 'it/status-site';

/** The forge's API base (FORGE_URL, `http://<address>:<port>`), or null when it is not set. */
function forge_url(): ?string
{
    $url = getenv('FORGE_URL');
    return is_string($url) && preg_match('#^http://\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$#D', $url) === 1 ? $url : null;
}

/**
 * GET `/api/<lesson>/<mode>/<what>` from the forge: ['status' => HTTP status, 'data' => the decoded JSON object or
 * null], or null when the forge could not be reached.
 *
 * @return array{status: int, data: ?array}|null
 */
function forge_api(Request $req, string $what): ?array
{
    $base = forge_url();
    if ($base === null || preg_match('#^(refs|pulls|pipelines|pipelines/\d{1,6}|audit|release)$#D', $what) !== 1) {
        return null;
    }
    $context = stream_context_create(['http' => ['timeout' => 3, 'ignore_errors' => true, 'follow_location' => 0]]);
    $body = @file_get_contents($base . '/api/' . $req->variant . '/' . $req->mode . '/' . $what, false, $context, 0, FORGE_ANSWER_MAX);
    if ($body === false || !isset($http_response_header[0]) || preg_match('#^HTTP/\S+ (\d{3})#', $http_response_header[0], $m) !== 1) {
        return null;
    }
    $data = json_decode($body, true);
    return ['status' => (int) $m[1], 'data' => is_array($data) ? $data : null];
}

/** A string field of an API object, '' when it is missing or not a string. */
function forge_str(array $a, string $key): string
{
    $v = $a[$key] ?? '';
    return is_string($v) ? $v : '';
}

/** A list field of an API object: only its array items. */
function forge_list(array $a, string $key): array
{
    $v = $a[$key] ?? [];
    return is_array($v) ? array_values(array_filter($v, 'is_array')) : [];
}

/** The first seven characters of a commit id. */
function forge_short(string $sha): string
{
    return preg_match('/^[0-9a-f]{40}$/D', $sha) === 1 ? substr($sha, 0, 7) : '';
}

/** An API timestamp (`2026-12-15T10:00:00Z`) as `2026-12-15 10:00 UTC`, or '' when it isn't one. */
function forge_when(string $iso): string
{
    return preg_match('/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2})?Z$/D', $iso, $m) === 1 ? $m[1] . ' ' . $m[2] . ' UTC' : '';
}

/** A ref's short name: `refs/heads/main` → `main`, `refs/tags/v1` → `v1`. */
function forge_ref_name(string $ref): string
{
    return (string) preg_replace('#^refs/(heads|tags)/#', '', $ref);
}

/** The four pages, by path under the mode's base. */
const FORGE_PAGES = ['it/code' => 'Code', 'it/pipelines' => 'Pipelines', 'ops/logs' => 'Audit log', 'it/status' => 'Service status'];

/** The sub-navigation between the four pages; `$active` is the open one. */
function forge_subnav(Request $req, string $active): string
{
    $items = '';
    foreach (FORGE_PAGES as $path => $label) {
        $current = $path === $active ? ' aria-current="page"' : '';
        $items .= '<li><a href="' . nordvik_e($req->base() . $path) . '"' . $current . '>' . nordvik_e($label) . '</a></li>';
    }
    return '<nav class="subnav" aria-label="Nordvik Git"><ul>' . $items . '</ul></nav>';
}

/** A page of the four in the IT layout: the sub-navigation, then `$mainHtml` (already escaped). */
function forge_page(Request $req, string $title, string $active, string $mainHtml, int $status = 200): Response
{
    return new Response($status, nordvik_page($title, $active, forge_subnav($req, $active) . "\n" . $mainHtml, $req->base()), [
        'Content-Type' => 'text/html; charset=utf-8',
        'Cache-Control' => 'no-store',
    ]);
}

/** The page that says the git server is not reachable (503). */
function forge_down_page(Request $req, string $title, string $active): Response
{
    return forge_page($req, $title, $active, '<h1>' . nordvik_e($title) . '</h1><p class="alert" role="alert">' . nordvik_e(FORGE_DOWN) . '</p>', 503);
}
