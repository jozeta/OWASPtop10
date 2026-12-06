<?php
declare(strict_types=1);

// IT's Deploy page (A08 dependency-confusion), the same safe page in every mode: a branch and a Deploy button for the
// internal app invoice-export. The intranet asks Nordvik's build server to build it (POST BUILDER_URL/build/<mode>, on
// the `build` network, R6), keeps the build's log in /tmp/deploy/<mode>.log and shows its last lines. How the build
// resolves its packages is the lesson, and it is the build server's recipe for the mode (builder/src/variants).

require_once __DIR__ . '/../../layout.php';
require_once __DIR__ . '/../../quiet.php';
require_once __DIR__ . '/../../trace.php';

const DEPLOY_PATH = 'deploy';
const DEPLOY_LOG_PATH = 'deploy/log';
const DEPLOY_LINES = 40;
const DEPLOY_DIR = '/tmp/deploy';
/** The build server keeps 256 KiB of a log, plus its first and last lines. */
const DEPLOY_MAX_ANSWER = 300 * 1024;
const DEPLOY_BRANCH = '/^[A-Za-z0-9._\/-]{1,64}$/D';
const DEPLOY_DOWN = 'The build server is not running.';

/** The build server's base URL (BUILDER_URL, `http://<address>:<port>`), or null when it is not set. */
function deploy_builder_url(): ?string
{
    $url = getenv('BUILDER_URL');
    return is_string($url) && preg_match('#^http://\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$#D', $url) === 1 ? $url : null;
}

function deploy_log_file(Request $req): string
{
    return DEPLOY_DIR . '/' . $req->mode . '.log';
}

/** The mode's last build log, or null when there is none yet. */
function deploy_last_log(Request $req): ?string
{
    $file = deploy_log_file($req);
    if (!is_file($file)) {
        return null;
    }
    $log = @file_get_contents($file, false, null, 0, DEPLOY_MAX_ANSWER);
    return is_string($log) ? $log : null;
}

/** Keeps the log as the mode's last one: written beside, then renamed, so a reader never sees half of it. */
function deploy_keep_log(Request $req, string $log): void
{
    if (!is_dir(DEPLOY_DIR)) {
        @mkdir(DEPLOY_DIR, 0700);
    }
    $tmp = DEPLOY_DIR . '/.' . $req->mode . '.' . bin2hex(random_bytes(6));
    if (@file_put_contents($tmp, $log) !== false) {
        @rename($tmp, deploy_log_file($req));
    }
}

/** The last non-empty line of a log (how the build ended). */
function deploy_outcome(string $log): string
{
    $lines = array_values(array_filter(explode("\n", $log), static fn (string $l): bool => trim($l) !== ''));
    return $lines === [] ? '' : $lines[count($lines) - 1];
}

/** The last DEPLOY_LINES lines of a log, without its final line break. */
function deploy_tail(string $log): string
{
    $lines = explode("\n", rtrim($log, "\n"));
    return implode("\n", array_slice($lines, -DEPLOY_LINES));
}

/**
 * Asks the build server for a build of the branch: ['status' => HTTP status, 'body' => its answer], or null when the
 * build server could not be reached.
 */
function deploy_request(string $builder, string $mode, string $branch): ?array
{
    $body = json_encode(['branch' => $branch], JSON_UNESCAPED_SLASHES);
    $context = stream_context_create(['http' => [
        'method' => 'POST',
        'header' => "Content-Type: application/json\r\n",
        'content' => $body,
        // A build may run for 60 s and answers when it ends.
        'timeout' => 75,
        'ignore_errors' => true,
        'follow_location' => 0,
    ]]);
    $answer = @file_get_contents($builder . '/build/' . $mode, false, $context, 0, DEPLOY_MAX_ANSWER);
    if ($answer === false || !isset($http_response_header[0]) || preg_match('#^HTTP/\S+ (\d{3})#', $http_response_header[0], $m) !== 1) {
        return null;
    }
    return ['status' => (int) $m[1], 'body' => $answer];
}

/** The page: the form, then the mode's last build log. `$alert` is a refusal shown above the log (the page then has `$status`). */
function deploy_page(Request $req, ?string $alert = null, int $status = 200): Response
{
    $log = deploy_last_log($req);
    $main = '<h1>Deploy</h1>
<p class="muted">Build <strong>invoice-export</strong>, Finance\'s invoice export, and deploy it. Its npm packages come from Nordvik\'s registry.</p>
<form class="row-form deploy-form" method="post" action="' . nordvik_e($req->base() . DEPLOY_PATH) . '" autocomplete="off">
<label>Branch<input name="branch" value="main" ' . NORDVIK_QUIET . '></label>
<button type="submit">Deploy</button>
</form>';
    if ($alert !== null) {
        $main .= '<p class="alert" role="alert">' . nordvik_e($alert) . '</p>';
    }
    if ($log === null) {
        $main .= '<p class="muted">No builds yet.</p>';
    } else {
        $main .= '<p class="log-head"><strong>Last build</strong> · ' . nordvik_e(deploy_outcome($log))
            . ' · <a href="' . nordvik_e($req->base() . DEPLOY_LOG_PATH) . '">Show the whole log</a></p>
<pre class="output build-log" aria-label="Build log">' . nordvik_e(deploy_tail($log)) . '</pre>';
    }
    return new Response($status, nordvik_page('Deploy', DEPLOY_PATH, $main, $req->base()));
}

function deploy_log_page(Request $req): Response
{
    $log = deploy_last_log($req);
    $main = '<h1>Build log</h1>
<p class="muted"><a href="' . nordvik_e($req->base() . DEPLOY_PATH) . '">Back to Deploy</a></p>';
    $main .= $log === null ? '<p class="muted">No builds yet.</p>' : '<pre class="output whole-log" aria-label="Build log">' . nordvik_e(rtrim($log, "\n")) . '</pre>';
    return new Response(200, nordvik_page('Build log', DEPLOY_PATH, $main, $req->base()));
}

function deploy(Request $req): Response
{
    $branch = $req->form['branch'] ?? null;
    if (!is_string($branch) || preg_match(DEPLOY_BRANCH, $branch) !== 1) {
        return deploy_page($req, 'Enter a branch name.', 400);
    }
    $builder = deploy_builder_url();
    if ($builder === null) {
        return deploy_page($req, DEPLOY_DOWN, 503);
    }
    nordvik_trace($req->variant, $req->mode, 'note', 'deploy: build of invoice-export, branch ' . $branch . ', requested');
    set_time_limit(90);
    $answer = deploy_request($builder, $req->mode, $branch);
    if ($answer === null) {
        nordvik_trace($req->variant, $req->mode, 'note', 'deploy: the build server did not answer');
        return deploy_page($req, DEPLOY_DOWN, 503);
    }
    if ($answer['status'] === 409) {
        return deploy_page($req, 'A build is already running. Try again in a moment.', 409);
    }
    if ($answer['status'] === 422 || $answer['status'] === 503) {
        return deploy_page($req, trim($answer['body']), $answer['status']);
    }
    if ($answer['status'] !== 200) {
        return deploy_page($req, 'The build server could not build it right now.', 502);
    }
    deploy_keep_log($req, $answer['body']);
    nordvik_trace($req->variant, $req->mode, 'note', 'deploy: ' . deploy_outcome($answer['body']));
    // Post/Redirect/Get: a reload shows the log, it doesn't build again.
    return new Response(303, '', ['Location' => $req->base() . DEPLOY_PATH]);
}

return static function (Request $req): Response {
    if ($req->path === DEPLOY_PATH) {
        if ($req->method === 'POST') {
            return deploy($req);
        }
        return $req->method === 'GET' || $req->method === 'HEAD' ? deploy_page($req) : nordvik_not_found($req->base());
    }
    if ($req->path === DEPLOY_LOG_PATH && ($req->method === 'GET' || $req->method === 'HEAD')) {
        return deploy_log_page($req);
    }
    return nordvik_not_found($req->base());
};
