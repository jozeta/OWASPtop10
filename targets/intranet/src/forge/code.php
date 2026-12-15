<?php
declare(strict_types=1);

// IT → Code: the lesson's repository on Nordvik Git as IT sees it: where to clone it, its branches and tags with
// their last commits, and its pull requests. Everything shown came from a push: escaped.

require_once __DIR__ . '/client.php';

const FORGE_CODE_PATH = 'it/code';

/** One table of refs (branches or tags), or a line saying there are none. */
function forge_refs_table(array $refs, string $caption, string $none): string
{
    if ($refs === []) {
        return '<p class="muted">' . nordvik_e($none) . '</p>';
    }
    $rows = '';
    foreach ($refs as $r) {
        $rows .= '<tr><td><code>' . nordvik_e(forge_ref_name(forge_str($r, 'name'))) . '</code></td><td><code>' . nordvik_e(forge_short(forge_str($r, 'sha'))) . '</code></td>'
            . '<td>' . nordvik_e(forge_str($r, 'subject')) . '</td><td>' . nordvik_e(forge_str($r, 'author')) . '</td><td>' . nordvik_e(forge_when(forge_str($r, 'date'))) . '</td></tr>';
    }
    return '<table class="forge-table"><caption>' . nordvik_e($caption) . '</caption><thead><tr><th scope="col">Name</th><th scope="col">Commit</th><th scope="col">Message</th><th scope="col">Author</th><th scope="col">Date</th></tr></thead><tbody>' . $rows . '</tbody></table>';
}

function forge_code_page(Request $req): Response
{
    $refs = forge_api($req, 'refs');
    $pulls = forge_api($req, 'pulls');
    if ($refs === null || $pulls === null || $refs['data'] === null || $pulls['data'] === null) {
        return forge_down_page($req, 'Code', FORGE_CODE_PATH);
    }
    $all = forge_list($refs['data'], 'refs');
    $branches = array_values(array_filter($all, static fn (array $r): bool => str_starts_with(forge_str($r, 'name'), 'refs/heads/')));
    $tags = array_values(array_filter($all, static fn (array $r): bool => str_starts_with(forge_str($r, 'name'), 'refs/tags/')));
    $clone = FORGE_GIT . '/' . $req->variant . '/' . $req->mode . '.git';
    $head = '<h1>' . nordvik_e(FORGE_REPO_NAME) . '</h1>
<p class="muted">Nordvik\'s Service status site. Clone it with your Nordvik account: <code class="clone-url">' . nordvik_e($clone) . '</code></p>
';
    $main = forge_refs_table($branches, 'Branches', 'No branches.') . '
' . forge_refs_table($tags, 'Tags', 'No tags.');
    $list = forge_list($pulls['data'], 'pulls');
    if ($list === []) {
        $main .= '<p class="muted">No pull requests.</p>';
    } else {
        $rows = '';
        foreach (array_reverse($list) as $p) {
            $id = $p['id'] ?? 0;
            $approved = ($p['approved'] ?? false) === true ? 'Approved' : 'Not reviewed';
            $rows .= '<tr><td>#' . nordvik_e(is_int($id) ? (string) $id : '') . '</td><td>' . nordvik_e(forge_str($p, 'title')) . '</td><td><code>' . nordvik_e(forge_str($p, 'branch')) . '</code></td>'
                . '<td>' . nordvik_e(forge_str($p, 'author')) . '</td><td>' . nordvik_e(ucfirst(forge_str($p, 'state'))) . '</td><td>' . nordvik_e($approved) . '</td><td>' . nordvik_e(forge_when(forge_str($p, 'updated'))) . '</td></tr>';
        }
        $main .= '<table class="forge-table"><caption>Pull requests</caption><thead><tr><th scope="col">#</th><th scope="col">Title</th><th scope="col">Branch</th><th scope="col">Author</th><th scope="col">State</th><th scope="col">Review</th><th scope="col">Updated</th></tr></thead><tbody>' . $rows . '</tbody></table>';
    }
    // The lists scroll in a box of their own, so the page fits the frame however many refs and pull requests there are.
    return forge_page($req, 'Code', FORGE_CODE_PATH, $head . '<div class="forge-lists" role="region" aria-label="Branches, tags and pull requests" tabindex="0">' . $main . '</div>');
}
