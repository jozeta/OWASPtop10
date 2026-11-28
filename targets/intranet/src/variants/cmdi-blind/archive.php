<?php
declare(strict_types=1);

// Finance's Invoice archive, the same page in every mode: pick a month, give the archive a label, and
// the month's invoices are packed into /tmp/archives/<label>.tar.gz. The page says only whether that
// worked, never what the command printed. Only how a mode runs tar differs (vulnerable.php, naive.php,
// fixed.php); the download below is the same safe code in every mode.

const CMDI_ARCHIVE_PATH = 'finance/archive';
const CMDI_ARCHIVE_DOWNLOAD_PATH = 'finance/archive/download';
const CMDI_ARCHIVE_DIR = '/tmp/archives';
const CMDI_INVOICES_DIR = '/var/www/data/invoices';

/** The months on file: value => label. The newest is preselected. */
const CMDI_ARCHIVE_MONTHS = ['2026-09' => 'September 2026', '2026-10' => 'October 2026'];

/** The archive names the download serves (and the page links to): a plain label and `.tar.gz`. */
const CMDI_ARCHIVE_FILE = '/^[A-Za-z0-9_-]{1,40}\.tar\.gz$/D';

const CMDI_ARCHIVE_MONTH_REFUSED = 'Choose a month from the list.';
const CMDI_ARCHIVE_FAILED = "We couldn't create the archive.";

/** One field of the form: null when it was not sent or is not one string. */
function cmdi_archive_field(Request $req, string $name): ?string
{
    $value = $req->form[$name] ?? null;
    return is_string($value) ? $value : null;
}

/** True when `$month` is one of the months on file. */
function cmdi_archive_month_ok(?string $month): bool
{
    return $month !== null && array_key_exists($month, CMDI_ARCHIVE_MONTHS);
}

/**
 * The page after tar ran with exit status `$status`: ready, with a link, when tar succeeded and the
 * archive is a file the download serves; otherwise "We couldn't create the archive."
 */
function cmdi_archive_done(Request $req, string $label, int $status): Response
{
    $file = $label . '.tar.gz';
    if ($status === 0 && preg_match(CMDI_ARCHIVE_FILE, $file) === 1 && is_file(CMDI_ARCHIVE_DIR . '/' . $file)) {
        return cmdi_archive_page($req, $file, null);
    }
    return cmdi_archive_page($req, null, CMDI_ARCHIVE_FAILED);
}

/**
 * `GET finance/archive/download?file=<label>.tar.gz`: only archive names, only from /tmp/archives, and
 * never a symlink. All three modes share /tmp/archives (lab state: Reset clears it), so an archive made
 * in one mode can be downloaded through another.
 *
 * The name is checked once and opened once: lstat says it is a regular file (not a symlink), and the
 * handle that is read must be that same file (device and inode), so swapping in a symlink between the
 * check and the open is refused rather than followed.
 */
function cmdi_archive_download(Request $req): Response
{
    $file = $req->query['file'] ?? null;
    if (!is_string($file) || preg_match(CMDI_ARCHIVE_FILE, $file) !== 1) {
        return nordvik_not_found($req->base());
    }
    $path = CMDI_ARCHIVE_DIR . '/' . $file;
    $link = @lstat($path);
    if ($link === false || ($link['mode'] & 0170000) !== 0100000) {
        return nordvik_not_found($req->base());
    }
    $handle = @fopen($path, 'rb');
    if ($handle === false) {
        return nordvik_not_found($req->base());
    }
    $opened = fstat($handle);
    $body = $opened !== false && $opened['dev'] === $link['dev'] && $opened['ino'] === $link['ino']
        ? stream_get_contents($handle)
        : false;
    fclose($handle);
    if ($body === false) {
        return nordvik_not_found($req->base());
    }
    return new Response(200, $body, [
        'Content-Type' => 'application/gzip',
        'Content-Disposition' => 'attachment; filename="' . $file . '"',
        'Cache-Control' => 'no-store',
    ]);
}

/**
 * The page. `$ready` is the archive's file name once it is created, `$error` a refusal or a failure
 * (the page is then a 400). The month and label the form was sent with are shown again.
 */
function cmdi_archive_page(Request $req, ?string $ready, ?string $error): Response
{
    $month = cmdi_archive_field($req, 'month');
    $chosen = cmdi_archive_month_ok($month) ? $month : array_key_last(CMDI_ARCHIVE_MONTHS);
    $options = '';
    $onFile = '';
    foreach (CMDI_ARCHIVE_MONTHS as $value => $name) {
        $selected = $value === $chosen ? ' selected' : '';
        $options .= '<option value="' . nordvik_e($value) . '"' . $selected . '>' . nordvik_e($name) . '</option>';
        $count = count(glob(CMDI_INVOICES_DIR . '/' . $value . '/*.pdf') ?: []);
        $onFile .= '<li>' . nordvik_e($name) . ' <strong>' . $count . ' invoices</strong></li>';
    }
    $label = cmdi_archive_field($req, 'label') ?? '';
    $main = '<h1>Invoice archive</h1>
<p class="muted">Pack a month\'s invoices into one file for the auditors.</p>
<form class="row-form" method="post" action="' . nordvik_e($req->base() . CMDI_ARCHIVE_PATH) . '" autocomplete="off">
<label>Month<select name="month">' . $options . '</select></label>
<label>Label<input name="label" placeholder="october-close" value="' . nordvik_e($label) . '" ' . NORDVIK_QUIET . '></label>
<button type="submit">Create archive</button>
</form>
<ul class="known-hosts" aria-label="Invoices on file">' . $onFile . '</ul>';
    if ($error !== null) {
        $main .= '<p class="alert" role="alert">' . nordvik_e($error) . '</p>';
    }
    if ($ready !== null) {
        $href = $req->base() . CMDI_ARCHIVE_DOWNLOAD_PATH . '?file=' . rawurlencode($ready);
        $main .= '<p class="ready" role="status">Your archive is ready: <a href="' . nordvik_e($href) . '" download>' . nordvik_e($ready) . '</a></p>';
    }
    return new Response($error === null ? 200 : 400, nordvik_page('Invoice archive', CMDI_ARCHIVE_PATH, $main, $req->base()));
}
