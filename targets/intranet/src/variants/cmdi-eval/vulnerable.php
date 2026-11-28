<?php // VULNERABLE ON PURPOSE: A03 cmdi-eval
// The expression is run as PHP code. Arithmetic is PHP, but so is shell_exec('id').
declare(strict_types=1);

require_once __DIR__ . '/calculator.php';

return static function (Request $req): Response {
    if ($req->path !== CMDI_CALCULATOR_PATH) {
        return nordvik_not_found($req->base());
    }
    $expr = cmdi_calculator_expr($req);
    if (!is_string($expr)) {
        return cmdi_calculator_page($req, null, null, $expr === false ? CMDI_CALCULATOR_FAILED : null);
    }
    nordvik_trace($req->variant, $req->mode, 'note', 'eval: return ' . $expr . ';');
    try {
        $result = (string) eval('return ' . $expr . ';'); // nosemgrep: php.lang.security.eval-use.eval-use -- intentional demo vulnerability
    } catch (\Throwable) {
        return cmdi_calculator_page($req, $expr, null, CMDI_CALCULATOR_FAILED);
    }
    return cmdi_calculator_page($req, $expr, $result, null);
};
