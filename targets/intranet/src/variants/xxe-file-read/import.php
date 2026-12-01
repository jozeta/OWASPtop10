<?php
declare(strict_types=1);

// Finance's Supplier e-invoices, the same page in every mode: paste a supplier's e-invoice (XML) and get a preview
// (supplier, invoice number, amount and the supplier's note) before it is imported. Only how a mode parses the XML
// differs (vulnerable.php, naive.php, fixed.php); the page, the field reader and the lab's bounds below are the
// same safe code in every mode.

const XXE_IMPORT_PATH = 'finance/import';
/** The textarea's maxlength, and the server's limit: 16 KB (a lab bound: it also limits how many references fit). */
const XXE_MAX_BYTES = 16384;
/** The note is cut at 4 KB (at a character boundary). */
const XXE_NOTE_MAX = 4096;
/** The other fields are short: a name, a number. */
const XXE_FIELD_MAX = 120;
/** The largest file an entity may load (the lab's bound, not the lesson): /etc/passwd and bankgirot.ini fit. */
const XXE_LOADER_MAX = 8192;
/**
 * At most this many `&` in a document (the lab's bound, not the lesson). libxml loads an external entity once and
 * copies it into every reference, so without it 16 KB of `&a;` would copy an 8 KiB file 5 000 times (40 MB, and more
 * memory than the intranet has under a few requests at once). With 16, the most copies any nesting of internal
 * entities can make is about 256 (2 MiB); libxml's own check refuses deeper "billion laughs" nesting as well.
 */
const XXE_MAX_REFERENCES = 16;
/** The encodings an e-invoice may declare: what the count of `&` above can see. */
const XXE_ENCODINGS = ['utf-8', 'utf-16'];

const XXE_INVALID = 'That is not a valid e-invoice.';
const XXE_TOO_LARGE = 'An e-invoice may be at most 16 KB.';

/** A mode's refusals, and the trace note each one gets. */
const XXE_REFUSALS = [
    'Invoices may not point to files.' => 'invoice import: refused (file://)',
    'Invoices with a DOCTYPE are not accepted.' => 'invoice import: refused (DOCTYPE)',
];

/**
 * The lab's bounds on what an external entity may load, in every mode. They are not the lesson (Fixed never asks
 * for an entity at all): they keep the demo inside the intranet container. Every load libxml makes (an entity, an
 * external DTD, a parameter entity) comes through here, and only a readable regular file of this container, named by
 * an absolute path or a `file:///` URL, at most 8 KiB and not under /proc, /sys or /dev, is handed back. Anything
 * else (http://, ftp://, php://, phar://, a relative name) loads nothing, so no entity ever reaches the network.
 * `$loaded` counts the files handed back, for the trace.
 */
function xxe_local_files_only(int &$loaded): Closure
{
    return static function (?string $public, ?string $system, array $context) use (&$loaded): ?string {
        if ($system === null) {
            return null;
        }
        $path = str_starts_with(strtolower($system), 'file://') ? substr($system, 7) : $system;
        if (!str_starts_with($path, '/') || str_contains($path, "\0")) {
            return null;
        }
        $real = realpath($path);
        if ($real === false || preg_match('#^/(proc|sys|dev)(/|$)#', $real) === 1 || !is_file($real) || !is_readable($real)) {
            return null;
        }
        $size = filesize($real);
        if ($size === false || $size > XXE_LOADER_MAX) {
            return null;
        }
        $loaded++;
        return $real;
    };
}

/**
 * The lab's bound on amplification, before any mode parses (see XXE_MAX_REFERENCES): the document is UTF-8, or UTF-16
 * with a byte order mark, declares no other encoding, and holds at most XXE_MAX_REFERENCES `&`. An encoding that spells
 * `&` differently (UTF-7's `+ACY-`, EBCDIC) would hide references from the count, so it is refused. Every encoding
 * declaration in the document counts, wherever it stands: a UTF-8 byte order mark (which libxml skips before it reads
 * the declaration) or anything else in front of one does not hide it. A UTF-16 document without a mark is counted on
 * its bytes, where every `&` is still the byte 0x26 (and each `&#…;` character reference starts with one).
 */
function xxe_within_bounds(string $xml): bool
{
    if (str_starts_with($xml, "\xFF\xFE") || str_starts_with($xml, "\xFE\xFF")) {
        $text = mb_convert_encoding($xml, 'UTF-8', 'UTF-16');
    } elseif (mb_check_encoding($xml, 'UTF-8')) {
        $text = $xml;
    } else {
        return false;
    }
    $plain = str_replace("\0", '', $text);
    if (preg_match_all('/<\?xml\b[^>]*?\bencoding\s*=\s*["\']?([^"\'\s?>]*)/i', $plain, $m) === false) {
        return false;
    }
    foreach ($m[1] as $encoding) {
        if (!in_array(strtolower($encoding), XXE_ENCODINGS, true)) {
            return false;
        }
    }
    return substr_count($text, '&') <= XXE_MAX_REFERENCES;
}

/** One field of the form: null when it was not sent or is not one string. */
function xxe_field(Request $req, string $name): ?string
{
    $value = $req->form[$name] ?? null;
    return is_string($value) ? $value : null;
}

/** The text of `$root`'s first child element named `$name`, or null when there is none. */
function xxe_child_text(DOMElement $root, string $name): ?string
{
    foreach ($root->childNodes as $node) {
        if ($node instanceof DOMElement && $node->localName === $name) {
            return $node->textContent;
        }
    }
    return null;
}

/**
 * The invoice's fields: ['supplier', 'number', 'amount', 'note'], or null when the document is not an e-invoice: the
 * root is `Invoice`, Supplier, Number and Amount are there and not empty, and Amount is a number (öre allowed). The
 * note is optional and cut at 4 KB; the amount is shown with a space between thousands ("12 450").
 */
function xxe_invoice_fields(DOMDocument $doc): ?array
{
    $root = $doc->documentElement;
    if ($root === null || $root->localName !== 'Invoice') {
        return null;
    }
    $supplier = trim(xxe_child_text($root, 'Supplier') ?? '');
    $number = trim(xxe_child_text($root, 'Number') ?? '');
    $amount = trim(xxe_child_text($root, 'Amount') ?? '');
    if ($supplier === '' || $number === '' || preg_match('/^\d{1,12}(?:\.\d{1,2})?$/D', $amount) !== 1) {
        return null;
    }
    $decimals = str_contains($amount, '.') ? 2 : 0;
    return [
        'supplier' => mb_substr($supplier, 0, XXE_FIELD_MAX, 'UTF-8'),
        'number' => mb_substr($number, 0, XXE_FIELD_MAX, 'UTF-8'),
        'amount' => number_format((float) $amount, $decimals, ',', ' '),
        'note' => mb_strcut(mb_scrub(xxe_child_text($root, 'Note') ?? '', 'UTF-8'), 0, XXE_NOTE_MAX, 'UTF-8'),
    ];
}

/**
 * The import page for one mode. `$parse(string $xml): DOMDocument|string` is the mode's parser: a document (a failed
 * parse leaves it without a root), or a refusal message.
 */
function invoice_import(Closure $parse): Closure
{
    return static function (Request $req) use ($parse): Response {
        if ($req->path !== XXE_IMPORT_PATH) {
            return nordvik_not_found($req->base());
        }
        if ($req->method !== 'POST') {
            return xxe_import_page($req, null, null);
        }
        $xml = xxe_field($req, 'xml');
        if ($xml !== null && strlen($xml) > XXE_MAX_BYTES) {
            return xxe_import_page($req, null, XXE_TOO_LARGE);
        }
        if ($xml === null || trim($xml) === '' || !xxe_within_bounds($xml)) {
            return xxe_import_page($req, null, XXE_INVALID);
        }
        $loaded = 0;
        $errors = libxml_use_internal_errors(true);
        libxml_set_external_entity_loader(xxe_local_files_only($loaded));
        try {
            $result = $parse($xml);
        } finally {
            libxml_set_external_entity_loader(null);
            libxml_clear_errors();
            libxml_use_internal_errors($errors);
        }
        if (is_string($result)) {
            if (isset(XXE_REFUSALS[$result])) {
                nordvik_trace($req->variant, $req->mode, 'note', XXE_REFUSALS[$result]);
            }
            return xxe_import_page($req, null, $result);
        }
        // The loader handed a file to the parser for this document's DOCTYPE (PHP's DOMEntity does not report an
        // entity's systemId, so the loader's count is the evidence).
        if ($loaded > 0 && $result->doctype !== null) {
            nordvik_trace($req->variant, $req->mode, 'note', 'invoice import: DOCTYPE with external entity → expanded');
        }
        $invoice = xxe_invoice_fields($result);
        if ($invoice === null) {
            return xxe_import_page($req, null, XXE_INVALID);
        }
        return xxe_import_page($req, $invoice, null);
    };
}

/**
 * The page: the form (with the XML that was sent, if any), then a refusal (a 400) or the preview. Every value is
 * escaped; the note is shown as it is, in a <pre>.
 */
function xxe_import_page(Request $req, ?array $invoice, ?string $error): Response
{
    $xml = $req->method === 'POST' ? (xxe_field($req, 'xml') ?? '') : '';
    $main = '<h1>Supplier e-invoices</h1>
<p class="muted">Paste a supplier\'s e-invoice (XML) to preview it before import.</p>
<form class="row-form import-form" method="post" action="' . nordvik_e($req->base() . XXE_IMPORT_PATH) . '" autocomplete="off">
<label>E-invoice (XML)<textarea name="xml" rows="2" maxlength="' . XXE_MAX_BYTES . '" required ' . NORDVIK_QUIET . '>' . nordvik_e(substr($xml, 0, XXE_MAX_BYTES)) . '</textarea></label>
<button type="submit">Preview import</button>
</form>';
    if ($error !== null) {
        $main .= '<p class="alert" role="alert">' . nordvik_e($error) . '</p>';
    }
    if ($invoice !== null) {
        $main .= '<table class="invoice-preview">
<thead><tr><th scope="col">Supplier</th><th scope="col">Invoice number</th><th scope="col">Amount (SEK)</th></tr></thead>
<tbody><tr><td>' . nordvik_e($invoice['supplier']) . '</td><td>' . nordvik_e($invoice['number']) . '</td><td class="amount">' . nordvik_e($invoice['amount']) . '</td></tr></tbody>
</table>
<h2 class="invoice-note-head">Note</h2>
<pre class="output document invoice-note" aria-label="Note">' . nordvik_e($invoice['note']) . '</pre>';
    }
    return new Response($error === null ? 200 : 400, nordvik_page('Supplier e-invoices', XXE_IMPORT_PATH, $main, $req->base()));
}
