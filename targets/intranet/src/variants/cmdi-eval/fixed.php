<?php
// Fixed: the expression is parsed as arithmetic (arith.php) and never run as code, so a function
// call is just text the parser doesn't accept.
declare(strict_types=1);

require_once __DIR__ . '/calculator.php';
require_once __DIR__ . '/arith.php';

return static function (Request $req): Response {
    if ($req->path !== CMDI_CALCULATOR_PATH) {
        return nordvik_not_found($req->base());
    }
    $expr = cmdi_calculator_expr($req);
    if ($expr === null) {
        return cmdi_calculator_page($req, null, null, null);
    }
    if (!is_string($expr)) {
        return cmdi_calculator_page($req, null, null, CMDI_CALCULATOR_FAILED);
    }
    try {
        $result = (string) nordvik_arith($expr);
    } catch (InvalidArgumentException) {
        nordvik_trace($req->variant, $req->mode, 'note', 'not arithmetic: ' . $expr);
        return cmdi_calculator_page($req, $expr, null, CMDI_CALCULATOR_FAILED);
    }
    // -0.0 (from `0 * -1`) would print as "-0"; a calculator shows 0.
    if ($result === '-0') {
        $result = '0';
    }
    nordvik_trace($req->variant, $req->mode, 'note', 'arithmetic: ' . $expr . ' = ' . $result . ' (no eval)');
    return cmdi_calculator_page($req, $expr, $result, null);
};
