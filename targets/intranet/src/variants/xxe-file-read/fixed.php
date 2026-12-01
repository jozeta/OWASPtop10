<?php
// Fixed: the parser keeps its safe defaults (no entity substitution, no DTD loading) and may not use the network,
// and an invoice with a DOCTYPE is refused: an e-invoice has none.
declare(strict_types=1);

require_once __DIR__ . '/import.php';

return invoice_import(static function (string $xml): DOMDocument|string {
    $doc = new DOMDocument();
    $doc->loadXML($xml, LIBXML_NONET);
    if ($doc->doctype !== null) {
        return 'Invoices with a DOCTYPE are not accepted.';
    }
    return $doc;
});
