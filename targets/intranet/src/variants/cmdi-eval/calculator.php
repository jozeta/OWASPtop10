<?php
declare(strict_types=1);

// Finance's Quick calculator, the same page in every mode: one expression, three examples Finance
// uses every week, and the result. Only how a mode works the result out differs.

const CMDI_CALCULATOR_PATH = 'finance/calculator';
const CMDI_CALCULATOR_LINES = 14;
const CMDI_CALCULATOR_FAILED = "That isn't a calculation we can do.";

/** The examples under the form: label => expression. */
const CMDI_CALCULATOR_EXAMPLES = [
    'VAT 25 %' => '1250 * 1.25',
    'Mileage 2.50 SEK/km' => '412 * 2.5',
    'Per diem' => '3 * 290',
];

/** The `expr` field: null when the form was not sent (or sent empty), false when it is not one string. */
function cmdi_calculator_expr(Request $req): string|false|null
{
    $expr = $req->query['expr'] ?? null;
    if ($expr === null || $expr === '') {
        return null;
    }
    return is_string($expr) ? $expr : false;
}

/**
 * The page. `$result` is what the calculation gave (null: nothing ran), `$error` why it did not (the
 * page is then a 400). `$expr` is shown in the field again.
 */
function cmdi_calculator_page(Request $req, ?string $expr, ?string $result, ?string $error): Response
{
    $action = $req->base() . CMDI_CALCULATOR_PATH;
    $examples = '';
    foreach (CMDI_CALCULATOR_EXAMPLES as $label => $example) {
        $examples .= '<li><a href="' . nordvik_e($action . '?' . http_build_query(['expr' => $example])) . '">'
            . nordvik_e($label) . '</a> <code>' . nordvik_e($example) . '</code></li>';
    }
    $main = '<h1>Quick calculator</h1>
<p class="muted">Work out an amount: numbers, + − × ÷, brackets and per cent.</p>
<form class="row-form" method="get" action="' . nordvik_e($action) . '" autocomplete="off">
<label>Calculation<input name="expr" placeholder="1250 * 1.25" value="' . nordvik_e($expr ?? '') . '" ' . NORDVIK_QUIET . '></label>
<button type="submit">Calculate</button>
</form>
<ul class="known-hosts" aria-label="Examples">' . $examples . '</ul>';
    if ($error !== null) {
        $main .= '<p class="alert" role="alert">' . nordvik_e($error) . '</p>';
    }
    if ($result !== null) {
        // The last CMDI_CALCULATOR_LINES lines, as the other tools show their output.
        $lines = explode("\n", rtrim('= ' . $result, "\n"));
        $shown = implode("\n", array_slice($lines, -CMDI_CALCULATOR_LINES));
        $main .= '<output class="output">' . nordvik_e($shown) . '</output>';
    }
    return new Response($error === null ? 200 : 400, nordvik_page('Quick calculator', CMDI_CALCULATOR_PATH, $main, $req->base()));
}
