<?php
declare(strict_types=1);

// IT's Runbooks, the same page in every mode: the runbooks, and the one `?page=` names. Only how a mode
// cleans that value into a relative path differs (vulnerable.php, naive.php, fixed.php); reading the
// file and showing it is this shared code.

/** The runbooks folder. */
const NORDVIK_RUNBOOKS = '/var/www/data/runbooks';
const NORDVIK_RUNBOOKS_PATH = 'it/runbooks';
const NORDVIK_RUNBOOK_LINES = 14;
const NORDVIK_RUNBOOK_MISSING = "We couldn't find that runbook.";

/** The runbooks the page lists: file name => title. */
const NORDVIK_RUNBOOK_LIST = [
    'vpn-setup.md' => 'VPN setup',
    'printer-reset.md' => 'Printer reset',
    'new-laptop.md' => 'New laptop',
    'guest wifi.md' => 'Guest Wi-Fi',
];

/** The first NORDVIK_RUNBOOK_LINES lines of a runbook, without the final line break. */
function nordvik_runbook_head(string $text): string
{
    $lines = explode("\n", rtrim(str_replace("\r\n", "\n", $text), "\n"));
    return implode("\n", array_slice($lines, 0, NORDVIK_RUNBOOK_LINES));
}

/**
 * The page. `$bookHtml` is the open runbook, already escaped ('' for none); `$missing` makes the page
 * the 404 "We couldn't find that runbook."
 */
function nordvik_runbooks_page(Request $req, string $bookHtml, bool $missing): Response
{
    // The links are written with rawurlencode twice (a name with a space would travel as `%2520`), so
    // the open one is the query value decoded once more.
    $page = $req->query['page'] ?? null;
    $open = $bookHtml !== '' && is_string($page) ? rawurldecode($page) : null;
    $list = '';
    foreach (NORDVIK_RUNBOOK_LIST as $name => $title) {
        $current = $name === $open ? ' aria-current="page"' : '';
        $href = $req->base() . NORDVIK_RUNBOOKS_PATH . '?page=' . rawurlencode(rawurlencode($name));
        $list .= '<li><a href="' . nordvik_e($href) . '"' . $current . '>' . nordvik_e($title) . '</a></li>';
    }
    $main = '<div class="documents-head"><h1>Runbooks</h1>
<ul class="documents" aria-label="Runbooks">' . $list . '</ul></div>';
    if ($missing) {
        $main .= '<p class="alert" role="alert">' . nordvik_e(NORDVIK_RUNBOOK_MISSING) . '</p>';
    }
    $main .= $bookHtml;
    return new Response($missing ? 404 : 200, nordvik_page('Runbooks', NORDVIK_RUNBOOKS_PATH, $main, $req->base()));
}

/**
 * The mode's handler. `$clean(string $page): ?string` turns the `page` parameter into the path to read,
 * relative to the runbooks folder, or refuses it (null: "We couldn't find that runbook.").
 */
function nordvik_read_runbook(callable $clean): Closure
{
    return static function (Request $req) use ($clean): Response {
        if ($req->path !== NORDVIK_RUNBOOKS_PATH) {
            return nordvik_not_found($req->base());
        }
        $page = $req->query['page'] ?? null;
        if ($page === null || $page === '') {
            return nordvik_runbooks_page($req, '', false);
        }
        if (!is_string($page)) {
            return nordvik_runbooks_page($req, '', true);
        }
        $relative = $clean($page);
        if ($relative === null) {
            nordvik_trace($req->variant, $req->mode, 'note', 'refused: ' . $page);
            return nordvik_runbooks_page($req, '', true);
        }
        $path = NORDVIK_RUNBOOKS . '/' . $relative;
        // Input hygiene, not the fix: a path with a NUL byte (also one decoded from `%2500`) names no file.
        if (str_contains($path, "\0")) {
            return nordvik_runbooks_page($req, '', true);
        }
        nordvik_trace($req->variant, $req->mode, 'note', 'file: ' . $path);
        $text = is_file($path) && is_readable($path) ? file_get_contents($path) : false;
        if ($text === false) {
            return nordvik_runbooks_page($req, '', true);
        }
        return nordvik_runbooks_page($req, '<pre class="output document">' . nordvik_e(nordvik_runbook_head($text)) . '</pre>', false);
    };
}
