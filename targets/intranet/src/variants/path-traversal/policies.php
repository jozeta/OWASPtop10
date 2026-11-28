<?php
declare(strict_types=1);

// HR's Policies, the same page in every mode: the policy documents, and the one `?doc=` names. Only how
// a mode turns that name into a path differs (vulnerable.php, naive.php, fixed.php); reading the file
// and showing it is this shared code.

/** The policies folder. HR's restricted folder, /var/www/data/hr-restricted, is next to it. */
const NORDVIK_POLICIES = '/var/www/data/policies';
const NORDVIK_POLICIES_PATH = 'hr/policies';
const NORDVIK_POLICY_LINES = 14;
const NORDVIK_POLICY_MISSING = "We couldn't find that document.";

/** The documents the page lists: file name => title. */
const NORDVIK_POLICY_LIST = [
    'employee-handbook.txt' => 'Employee handbook',
    'travel-policy.txt' => 'Travel policy',
    'holiday-calendar-2026.txt' => 'Holiday calendar 2026',
];

/** The first NORDVIK_POLICY_LINES lines of a document, without the final line break. */
function nordvik_policy_head(string $text): string
{
    $lines = explode("\n", rtrim(str_replace("\r\n", "\n", $text), "\n"));
    return implode("\n", array_slice($lines, 0, NORDVIK_POLICY_LINES));
}

/**
 * The page. `$docHtml` is the open document, already escaped ('' for none); `$message` a refusal:
 * "We couldn't find that document." makes the page a 404, any other message a 400.
 */
function nordvik_policies_page(Request $req, string $docHtml, ?string $message): Response
{
    // The open document is marked in the list (the frame is short: no separate title above it), by its
    // file name: `./travel-policy.txt` opens the travel policy too. Only the mark; reading is the mode's.
    $doc = $req->query['doc'] ?? null;
    $open = $docHtml !== '' && is_string($doc) ? basename($doc) : null;
    $list = '';
    foreach (NORDVIK_POLICY_LIST as $name => $title) {
        $current = $name === $open ? ' aria-current="page"' : '';
        $list .= '<li><a href="' . nordvik_e($req->base() . NORDVIK_POLICIES_PATH . '?doc=' . rawurlencode($name)) . '"' . $current . '>' . nordvik_e($title) . '</a></li>';
    }
    $main = '<div class="documents-head"><h1>Policies</h1>
<ul class="documents" aria-label="Policy documents">' . $list . '</ul></div>';
    if ($message !== null) {
        $main .= '<p class="alert" role="alert">' . nordvik_e($message) . '</p>';
    }
    $main .= $docHtml;
    $status = $message === null ? 200 : ($message === NORDVIK_POLICY_MISSING ? 404 : 400);
    return new Response($status, nordvik_page('Policies', NORDVIK_POLICIES_PATH, $main, $req->base()));
}

/**
 * The mode's handler. `$resolve(string $doc): array{0: ?string, 1: ?string}` turns the `doc` parameter
 * into the path to read, or refuses it with a message (null: "We couldn't find that document.").
 */
function nordvik_read_policy(callable $resolve): Closure
{
    return static function (Request $req) use ($resolve): Response {
        if ($req->path !== NORDVIK_POLICIES_PATH) {
            return nordvik_not_found($req->base());
        }
        $doc = $req->query['doc'] ?? null;
        if ($doc === null || $doc === '') {
            return nordvik_policies_page($req, '', null);
        }
        // Input hygiene, not the fix: a name that is not one string, or has a NUL byte, names no file.
        if (!is_string($doc) || str_contains($doc, "\0")) {
            return nordvik_policies_page($req, '', NORDVIK_POLICY_MISSING);
        }
        [$path, $refusal] = $resolve($doc);
        if ($path === null) {
            nordvik_trace($req->variant, $req->mode, 'note', 'refused: ' . $doc);
            return nordvik_policies_page($req, '', $refusal ?? NORDVIK_POLICY_MISSING);
        }
        nordvik_trace($req->variant, $req->mode, 'note', 'file: ' . $path);
        $text = is_file($path) && is_readable($path) ? file_get_contents($path) : false;
        if ($text === false) {
            return nordvik_policies_page($req, '', NORDVIK_POLICY_MISSING);
        }
        return nordvik_policies_page($req, '<pre class="output document">' . nordvik_e(nordvik_policy_head($text)) . '</pre>', null);
    };
}
