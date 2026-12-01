<?php // VULNERABLE ON PURPOSE: A05 xxe-file-read
// Naive fix: an invoice that says `file://` is refused, but the parser still expands external entities, and libxml
// reads a plain path (`SYSTEM "/var/www/…"`) as a file name too.
declare(strict_types=1);

require_once __DIR__ . '/import.php';

return invoice_import(static function (string $xml): DOMDocument|string {
    if (stripos($xml, 'file://') !== false) { // nosemgrep -- intentional demo vulnerability
        return 'Invoices may not point to files.';
    }
    $doc = new DOMDocument();
    $doc->loadXML($xml, LIBXML_NOENT | LIBXML_DTDLOAD); // nosemgrep -- intentional demo vulnerability
    return $doc;
});
