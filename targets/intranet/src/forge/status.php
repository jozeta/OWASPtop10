<?php
declare(strict_types=1);

// IT → Service status (P-F2, P-F5): what production runs, the mode's current release, a deployed commit's own site/.
// The release is whatever was pushed, so it is untrusted markup, and it is shown with three locks:
//  - Sanitised here to a narrow allowlist: text, and a fixed set of plain elements with a fixed set of attributes; no
//    script, no event handler, no style attribute, no form, no embedded content, no URL but a same-page anchor; ids
//    get a `release-` prefix. Anything else is dropped (script, style, media, forms, …) or unwrapped (an unknown
//    element keeps its text). Its CSS (its own .css files it links, and its <style> elements) loses every url(),
//    image(), @import, backslash and `<`.
//  - Rendered inside the intranet's own shell (the IT layout), never as a document of its own.
//  - Served under a strict CSP: nothing loads but the intranet's stylesheet, its font and frame.js (by a nonce),
//    images only as data:, no base, no form, and only the presenter may frame it. Apache's own CSP header is not added
//    on this path (zz-nordvik.conf), so this one is the page's only policy.

require_once __DIR__ . '/client.php';

const FORGE_STATUS_PATH = 'it/status';
const FORGE_RELEASE_MAX = 64 * 1024;
const FORGE_RELEASE_DEPTH = 40;
const FORGE_RELEASE_NODES = 5000;

/** Elements kept, with their children. */
const FORGE_RELEASE_TAGS = [
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'span', 'section', 'header', 'footer', 'main', 'article', 'aside', 'nav',
    'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'strong', 'em', 'b', 'i', 'u', 's', 'small', 'mark', 'sub', 'sup', 'abbr', 'time',
    'code', 'pre', 'kbd', 'samp', 'blockquote', 'q', 'cite', 'br', 'hr', 'wbr', 'figure', 'figcaption', 'address',
    'table', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'a',
];
/** Elements with no closing tag. */
const FORGE_RELEASE_VOID = ['br', 'hr', 'wbr'];
/** Elements dropped with everything inside them. */
const FORGE_RELEASE_DROP = [
    'script', 'style', 'link', 'meta', 'base', 'title', 'head', 'noscript', 'template', 'iframe', 'frame', 'frameset',
    'object', 'embed', 'applet', 'portal', 'img', 'picture', 'source', 'track', 'video', 'audio', 'canvas', 'svg', 'math',
    'form', 'input', 'button', 'textarea', 'select', 'option', 'optgroup', 'datalist', 'output', 'label', 'fieldset',
    'legend', 'dialog', 'slot', 'map', 'area', 'param', 'xmp', 'plaintext', 'listing', 'noembed', 'noframes', 'marquee',
];
/** Attributes kept (on any kept element), each with the values it may have. */
const FORGE_RELEASE_ATTRS = [
    'class' => '/^[A-Za-z0-9 _-]{1,200}$/D',
    'id' => '/^[A-Za-z][A-Za-z0-9_-]{0,63}$/D',
    'title' => '/^[^<>]{1,200}$/uD',
    'lang' => '/^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})?$/D',
    'dir' => '/^(ltr|rtl|auto)$/D',
    'datetime' => '/^[0-9T:+\- Z.]{1,40}$/D',
    'colspan' => '/^\d{1,2}$/D',
    'rowspan' => '/^\d{1,2}$/D',
    'scope' => '/^(row|col|rowgroup|colgroup)$/D',
    'href' => '/^#[A-Za-z][A-Za-z0-9_-]{0,63}$/D',
];

/** CSS with every way to load something, escape the style element or spell around the rules taken out. */
function forge_release_css(string $css): string
{
    $css = mb_scrub($css, 'UTF-8');
    $css = str_replace(['\\', '<', "\0"], '', $css);
    $css = (string) preg_replace('#/\*.*?(\*/|$)#s', '', $css);
    $css = (string) preg_replace('/@import\b[^;{}]*;?/i', '', $css);
    $css = (string) preg_replace('/\b(?:-webkit-)?(?:url|image-set|image|cross-fade|element|src)\s*\([^)]*\)?/i', 'none', $css);
    return substr($css, 0, FORGE_RELEASE_MAX);
}

/** A kept element's attributes, as markup (escaped); a same-page anchor and an id get the release's prefix. */
function forge_release_attrs(DOMElement $el, string $tag): string
{
    $out = '';
    foreach ($el->attributes ?? [] as $attr) {
        $name = strtolower($attr->name);
        $value = $attr->value;
        $pattern = FORGE_RELEASE_ATTRS[$name] ?? null;
        if ($pattern === null || ($name === 'href' && $tag !== 'a') || preg_match($pattern, $value) !== 1) {
            continue;
        }
        if ($name === 'id') {
            $value = 'release-' . $value;
        } elseif ($name === 'href') {
            $value = '#release-' . substr($value, 1);
        }
        $out .= ' ' . $name . '="' . nordvik_e($value) . '"';
    }
    return $out;
}

/** A node's children as sanitised markup. */
function forge_release_children(DOMNode $node, int $depth, int &$budget): string
{
    $out = '';
    foreach ($node->childNodes as $child) {
        if (--$budget < 0) {
            break;
        }
        if ($child instanceof DOMText) {
            $out .= nordvik_e($child->data);
            continue;
        }
        if (!$child instanceof DOMElement || $depth >= FORGE_RELEASE_DEPTH) {
            continue;
        }
        $tag = strtolower($child->localName ?? '');
        if (in_array($tag, FORGE_RELEASE_DROP, true)) {
            continue;
        }
        if (!in_array($tag, FORGE_RELEASE_TAGS, true)) {
            // An element we don't know keeps its text, never itself.
            $out .= forge_release_children($child, $depth + 1, $budget);
            continue;
        }
        $open = '<' . $tag . forge_release_attrs($child, $tag) . '>';
        $out .= in_array($tag, FORGE_RELEASE_VOID, true) ? $open : $open . forge_release_children($child, $depth + 1, $budget) . '</' . $tag . '>';
    }
    return $out;
}

/**
 * A release (its files, path → text) as ['body' => sanitised markup, 'css' => sanitised CSS], from its index.html and
 * the CSS it uses: the release's own .css files its links name, then its <style> elements, in document order.
 *
 * @param array<string, string> $files
 * @return array{body: string, css: string}
 */
function forge_release_render(array $files): array
{
    $html = $files['index.html'] ?? '';
    if (!is_string($html) || $html === '') {
        return ['body' => '', 'css' => ''];
    }
    $doc = new DOMDocument();
    $previous = libxml_use_internal_errors(true);
    // The charset first, so libxml reads UTF-8; no network, no entity loading.
    $doc->loadHTML('<?xml encoding="UTF-8"><meta charset="utf-8">' . substr($html, 0, FORGE_RELEASE_MAX), LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING | LIBXML_COMPACT);
    libxml_clear_errors();
    libxml_use_internal_errors($previous);
    $css = '';
    foreach ((new DOMXPath($doc))->query('//link | //style') ?: [] as $el) {
        if (!$el instanceof DOMElement) {
            continue;
        }
        if (strtolower($el->localName ?? '') === 'style') {
            $css .= $el->textContent . "\n";
            continue;
        }
        $href = preg_replace('#^\./#', '', $el->getAttribute('href'));
        if (preg_match('/\bstylesheet\b/i', $el->getAttribute('rel')) === 1 && is_string($href) && str_ends_with($href, '.css') && is_string($files[$href] ?? null)) {
            $css .= $files[$href] . "\n";
        }
    }
    $body = $doc->getElementsByTagName('body')->item(0);
    $budget = FORGE_RELEASE_NODES;
    return ['body' => $body === null ? '' : forge_release_children($body, 0, $budget), 'css' => forge_release_css($css)];
}

/** The page's only Content-Security-Policy, for one response's nonce. */
function forge_status_csp(string $nonce): string
{
    return "default-src 'none'; script-src 'nonce-" . $nonce . "'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors " . nordvik_presenter_origin();
}

/** Service status: production's release in the IT layout, under its own CSP. */
function forge_status_page(Request $req): Response
{
    $nonce = base64_encode(random_bytes(18));
    $answer = forge_api($req, 'release');
    $status = 200;
    $headHtml = '';
    $main = forge_subnav($req, FORGE_STATUS_PATH) . "\n";
    if ($answer === null || $answer['data'] === null || $answer['status'] !== 200) {
        $status = 503;
        $main .= '<h1>Service status</h1><p class="alert" role="alert">' . nordvik_e(FORGE_DOWN) . '</p>';
    } elseif (!is_array($answer['data']['release'] ?? null)) {
        $main .= '<h1>Service status</h1><p class="muted">Nothing is deployed to production.</p>';
    } else {
        $release = $answer['data']['release'];
        $files = array_filter(is_array($release['files'] ?? null) ? $release['files'] : [], 'is_string');
        $rendered = forge_release_render($files);
        if ($rendered['css'] !== '') {
            $headHtml = '<style>' . $rendered['css'] . "</style>\n";
        }
        $main .= '<p class="release-head">Production runs <code>' . nordvik_e(forge_ref_name(forge_str($release, 'ref'))) . '</code> at <code>' . nordvik_e(forge_short(forge_str($release, 'sha'))) . '</code>, deployed '
            . nordvik_e(forge_when(forge_str($release, 'deployed'))) . ' by ' . nordvik_e(forge_str($release, 'actor')) . '.</p>
<section class="release" aria-label="Service status">' . $rendered['body'] . '</section>';
    }
    $page = nordvik_page('Service status', FORGE_STATUS_PATH, $main, $req->base(), null, 'sso/logout', null, $headHtml, $nonce);
    return new Response($status, $page, [
        'Content-Type' => 'text/html; charset=utf-8',
        'Cache-Control' => 'no-store',
        'Content-Security-Policy' => forge_status_csp($nonce),
        'X-Content-Type-Options' => 'nosniff',
    ]);
}
