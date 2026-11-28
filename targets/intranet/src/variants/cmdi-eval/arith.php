<?php
declare(strict_types=1);

// The fixed calculator's arithmetic: a small recursive-descent parser, so an expression is only ever
// read as numbers and operators, never run as PHP.
//
//   expr    = term { ("+" | "-") term }
//   term    = unary { ("*" | "/") unary }
//   unary   = "-" unary | percent
//   percent = primary [ "%" ]            (25% is 0.25)
//   `%` is a postfix "per cent" on a primary, not an operator between terms: 100 + 10% is 100.1.
//   primary = number | "(" expr ")"
//   number  = digit { digit } [ "." digit { digit } ]
//
// Spaces and tabs may go between tokens. Anything else throws InvalidArgumentException.

const NORDVIK_ARITH_MAX = 200;

function nordvik_arith(string $expr): float
{
    if (strlen($expr) > NORDVIK_ARITH_MAX) {
        throw new InvalidArgumentException('too long');
    }
    $at = 0;
    $value = nordvik_arith_expr($expr, $at);
    nordvik_arith_space($expr, $at);
    if ($at !== strlen($expr)) {
        throw new InvalidArgumentException('unexpected input at ' . $at);
    }
    return nordvik_arith_finite($value);
}

function nordvik_arith_finite(float $value): float
{
    if (!is_finite($value)) {
        throw new InvalidArgumentException('out of range');
    }
    return $value;
}

function nordvik_arith_space(string $s, int &$at): void
{
    $at += strspn($s, " \t", $at);
}

/** The next character after any spaces, or '' at the end. */
function nordvik_arith_peek(string $s, int &$at): string
{
    nordvik_arith_space($s, $at);
    return $s[$at] ?? '';
}

function nordvik_arith_expr(string $s, int &$at): float
{
    $value = nordvik_arith_term($s, $at);
    while (($op = nordvik_arith_peek($s, $at)) === '+' || $op === '-') {
        $at++;
        $right = nordvik_arith_term($s, $at);
        $value = nordvik_arith_finite($op === '+' ? $value + $right : $value - $right);
    }
    return $value;
}

function nordvik_arith_term(string $s, int &$at): float
{
    $value = nordvik_arith_unary($s, $at);
    while (($op = nordvik_arith_peek($s, $at)) === '*' || $op === '/') {
        $at++;
        $right = nordvik_arith_unary($s, $at);
        if ($op === '/' && $right == 0.0) {
            throw new InvalidArgumentException('division by zero');
        }
        $value = nordvik_arith_finite($op === '*' ? $value * $right : $value / $right);
    }
    return $value;
}

function nordvik_arith_unary(string $s, int &$at): float
{
    if (nordvik_arith_peek($s, $at) === '-') {
        $at++;
        return -nordvik_arith_unary($s, $at);
    }
    $value = nordvik_arith_primary($s, $at);
    if (nordvik_arith_peek($s, $at) === '%') {
        $at++;
        $value /= 100;
    }
    return $value;
}

function nordvik_arith_primary(string $s, int &$at): float
{
    if (nordvik_arith_peek($s, $at) === '(') {
        $at++;
        $value = nordvik_arith_expr($s, $at);
        if (nordvik_arith_peek($s, $at) !== ')') {
            throw new InvalidArgumentException('missing )');
        }
        $at++;
        return $value;
    }
    if (preg_match('/\G[0-9]+(?:\.[0-9]+)?/', $s, $m, 0, $at) !== 1) {
        throw new InvalidArgumentException('expected a number at ' . $at);
    }
    $at += strlen($m[0]);
    return nordvik_arith_finite((float) $m[0]);
}
