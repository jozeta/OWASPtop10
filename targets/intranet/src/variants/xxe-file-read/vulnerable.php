<?php // VULNERABLE ON PURPOSE: A05 xxe-file-read
// The parser is told to substitute entities (LIBXML_NOENT) and to load DTDs (LIBXML_DTDLOAD), so an invoice whose
// DOCTYPE declares an external entity gets the named file's text wherever the entity is used: here, in the note.
declare(strict_types=1);

require_once __DIR__ . '/import.php';

return invoice_import(static function (string $xml): DOMDocument|string {
    $doc = new DOMDocument();
    $doc->loadXML($xml, LIBXML_NOENT | LIBXML_DTDLOAD); // nosemgrep -- intentional demo vulnerability
    return $doc;
});
