<?php
declare(strict_types=1);

// IT's Network check, the same page in every mode: a form for one host, the hosts IT checks most,
// and the tool's output. Only how a mode runs ping differs (vulnerable.php, naive.php, fixed.php).

const CMDI_NETWORK_PATH = 'it/network';
const CMDI_NETWORK_LINES = 14;
const CMDI_NETWORK_FAILED = "We couldn't check that host.";

/** The hosts IT checks most: name => address. */
const CMDI_KNOWN_HOSTS = ['Shop' => '10.68.0.11', 'Customer portal' => '10.68.0.12', 'Mail relay' => '10.68.0.13'];

/** The `host` field: null when the form was not sent (or sent empty), false when it is not one string. */
function cmdi_network_host(Request $req): string|false|null
{
    $host = $req->query['host'] ?? null;
    if ($host === null || $host === '') {
        return null;
    }
    return is_string($host) ? $host : false;
}

/** The last CMDI_NETWORK_LINES lines of a tool's output, without the final line break. */
function cmdi_network_tail(string $output): string
{
    $lines = explode("\n", rtrim($output, "\n"));
    return implode("\n", array_slice($lines, -CMDI_NETWORK_LINES));
}

/**
 * The page. `$output` is what the tool printed (null: nothing ran), `$error` a refusal (the page is
 * then a 400). The host the form was sent with is shown in the field again.
 */
function cmdi_network_page(Request $req, ?string $output, ?string $error): Response
{
    $host = cmdi_network_host($req);
    $value = is_string($host) ? $host : '';
    $known = '';
    foreach (CMDI_KNOWN_HOSTS as $name => $address) {
        $known .= '<li>' . nordvik_e($name) . ' <code>' . nordvik_e($address) . '</code></li>';
    }
    $main = '<h1>Network check</h1>
<p class="muted">Ping a server to see whether it answers.</p>
<form class="row-form" method="get" action="' . nordvik_e($req->base() . CMDI_NETWORK_PATH) . '" autocomplete="off">
<label>Host name or IP address<input name="host" placeholder="10.68.0.11" value="' . nordvik_e($value) . '" ' . NORDVIK_QUIET . '></label>
<button type="submit">Ping</button>
</form>
<ul class="known-hosts" aria-label="Known hosts">' . $known . '</ul>';
    if ($error !== null) {
        $main .= '<p class="alert" role="alert">' . nordvik_e($error) . '</p>';
    }
    if ($output !== null) {
        $main .= '<pre class="output">' . nordvik_e(cmdi_network_tail($output)) . '</pre>';
    }
    return new Response($error === null ? 200 : 400, nordvik_page('Network check', CMDI_NETWORK_PATH, $main, $req->base()));
}
