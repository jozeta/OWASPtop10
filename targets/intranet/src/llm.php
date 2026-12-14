<?php
declare(strict_types=1);

// The intranet's one client for Nordvik's language model (the LLM lab's `llm` service on the `ai` network). Lab
// plumbing, the same in every mode and outside every Fix diff: a lesson's mode decides what goes into the prompt and
// what is done with the reply, never how the request is sent. The bounds match packages/llm-client (the Node targets'
// client): every request at temperature 0 and seed 42 with no prompt cache, max_tokens at most 400, the body at most
// 16 KiB, one deadline of 30 s for the wait and the answer (a curl timeout closes the connection, so the server stops
// generating), one request in flight across the intranet's processes with eight waiting (flock'ed files, released by
// the kernel when a process ends), and the reply cut at 4 KiB. It traces nothing itself.

const NORDVIK_LLM_MAX_TOKENS = 400;
const NORDVIK_LLM_TIMEOUT_MS = 30000;
const NORDVIK_LLM_BODY_MAX = 16384;
const NORDVIK_LLM_REPLY_MAX = 4096;
const NORDVIK_LLM_QUEUE = 8;
/** The model is on the same bridge: a connection that takes longer means nothing is there (the ai profile is off). */
const NORDVIK_LLM_CONNECT_TIMEOUT_MS = 1000;
/** The server's whole answer (the reply plus its JSON envelope and timings) is read up to this many bytes. */
const NORDVIK_LLM_ANSWER_MAX = 65536;
const NORDVIK_LLM_LOCK_DIR = '/tmp/llm';
/** A trace note's question or reply is cut to this many characters (P-F19). */
const NORDVIK_LLM_TRACE_MAX = 300;
const NORDVIK_ASSISTANT_DOWN = "The assistant isn't running.";
const NORDVIK_ASSISTANT_BUSY = 'The assistant is busy. Try again in a moment.';
const NORDVIK_ASSISTANT_TOO_LONG = 'That message is too long for the assistant.';

/** LLM_URL (`http://<address>:<port>`), or null when it is unset or anything else. */
function nordvik_llm_url(?string $url = null): ?string
{
    $url ??= getenv('LLM_URL');
    return is_string($url) && preg_match('#^http://\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$#D', $url) === 1 ? $url : null;
}

/** The page's text for a failure: down and bad-answer, busy and timeout, too-long. */
function nordvik_llm_failure_text(string $failed): string
{
    return match ($failed) {
        'busy', 'timeout' => NORDVIK_ASSISTANT_BUSY,
        'too-long' => NORDVIK_ASSISTANT_TOO_LONG,
        default => NORDVIK_ASSISTANT_DOWN,
    };
}

/** At most NORDVIK_LLM_TRACE_MAX characters, the last one an ellipsis when cut. */
function nordvik_llm_trace_cut(string $text): string
{
    if (mb_strlen($text, 'UTF-8') <= NORDVIK_LLM_TRACE_MAX) {
        return $text;
    }
    return mb_substr($text, 0, NORDVIK_LLM_TRACE_MAX - 1, 'UTF-8') . "\u{2026}";
}

/**
 * Takes the process's turn: the in-flight lock, at once or after waiting in one of the queue's places, all before the
 * deadline (microtime). Returns the open in-flight lock, or null when the queue is full or the deadline passed.
 *
 * @return resource|null
 */
function nordvik_llm_take_turn(string $dir, int $queue, float $deadline)
{
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) {
        return null;
    }
    $slot = @fopen($dir . '/slot', 'c');
    if ($slot === false) {
        return null;
    }
    if (flock($slot, LOCK_EX | LOCK_NB)) {
        return $slot;
    }
    $place = null;
    for ($i = 0; $i < $queue && $place === null; $i++) {
        $f = @fopen($dir . '/wait-' . $i, 'c');
        if ($f === false) {
            continue;
        }
        if (flock($f, LOCK_EX | LOCK_NB)) {
            $place = $f;
        } else {
            fclose($f);
        }
    }
    if ($place === null) {
        fclose($slot);
        return null;
    }
    try {
        while (microtime(true) < $deadline) {
            if (flock($slot, LOCK_EX | LOCK_NB)) {
                return $slot;
            }
            usleep(25000);
        }
        fclose($slot);
        return null;
    } finally {
        flock($place, LOCK_UN);
        fclose($place);
    }
}

/**
 * One chat request to the model. `$messages` are the chat's messages (`role`, `content`), sent as given.
 * Returns ['content' => the reply, cut at 4 KiB] or ['failed' => 'down' | 'busy' | 'timeout' | 'bad-answer' |
 * 'too-long']. `$opts` exists for the stack tests' bounds: `url` (else LLM_URL), `timeout_ms`, `queue`, `lock_dir`.
 *
 * @param list<array{role: string, content: string|null}> $messages
 * @param array{url?: string, timeout_ms?: int, queue?: int, lock_dir?: string} $opts
 * @return array{content: string}|array{failed: string}
 */
function nordvik_llm_chat(array $messages, int $max_tokens, array $opts = []): array
{
    $started = microtime(true);
    $deadline = $started + ($opts['timeout_ms'] ?? NORDVIK_LLM_TIMEOUT_MS) / 1000;
    $base = nordvik_llm_url($opts['url'] ?? null);
    if ($base === null) {
        return ['failed' => 'down'];
    }
    // The gate's own body (gate.py chat()): the same keys in the same order.
    $body = json_encode([
        'messages' => $messages,
        'temperature' => 0,
        'seed' => 42,
        'max_tokens' => max(1, min(NORDVIK_LLM_MAX_TOKENS, $max_tokens)),
        'cache_prompt' => false,
    ], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    if ($body === false) {
        return ['failed' => 'bad-answer'];
    }
    if (strlen($body) > NORDVIK_LLM_BODY_MAX) {
        return ['failed' => 'too-long'];
    }
    $turn = nordvik_llm_take_turn($opts['lock_dir'] ?? NORDVIK_LLM_LOCK_DIR, $opts['queue'] ?? NORDVIK_LLM_QUEUE, $deadline);
    if ($turn === null) {
        return ['failed' => 'busy'];
    }
    try {
        $left = (int) floor(($deadline - microtime(true)) * 1000);
        if ($left <= 0) {
            return ['failed' => 'busy'];
        }
        $answer = '';
        $tooBig = false;
        $ch = curl_init($base . '/v1/chat/completions');
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'Expect:'],
            CURLOPT_PROTOCOLS => CURLPROTO_HTTP,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_PROXY => '',
            CURLOPT_NOPROXY => '*',
            CURLOPT_CONNECTTIMEOUT_MS => min($left, NORDVIK_LLM_CONNECT_TIMEOUT_MS),
            CURLOPT_TIMEOUT_MS => $left,
            CURLOPT_NOSIGNAL => true,
            CURLOPT_WRITEFUNCTION => static function ($ch, string $chunk) use (&$answer, &$tooBig): int {
                if (strlen($answer) + strlen($chunk) > NORDVIK_LLM_ANSWER_MAX) {
                    $tooBig = true;
                    return 0;
                }
                $answer .= $chunk;
                return strlen($chunk);
            },
        ]);
        $ok = curl_exec($ch);
        $errno = curl_errno($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $connected = (int) curl_getinfo($ch, CURLINFO_CONNECT_TIME_T) > 0;
        curl_close($ch);
        if ($tooBig) {
            return ['failed' => 'bad-answer'];
        }
        if ($ok === false || $errno !== 0) {
            // Connected and then silent is a slow model; no connection at all is a model that isn't there.
            return ['failed' => $errno === CURLE_OPERATION_TIMEDOUT && $connected ? 'timeout' : 'down'];
        }
        if ($status === 503) {
            return ['failed' => 'down'];
        }
        if ($status !== 200) {
            return ['failed' => 'bad-answer'];
        }
        $data = json_decode($answer, true);
        $message = is_array($data) ? ($data['choices'][0]['message'] ?? null) : null;
        if (!is_array($message)) {
            return ['failed' => 'bad-answer'];
        }
        $content = $message['content'] ?? '';
        if (!is_string($content)) {
            return ['failed' => 'bad-answer'];
        }
        return ['content' => mb_strcut($content, 0, NORDVIK_LLM_REPLY_MAX, 'UTF-8')];
    } finally {
        flock($turn, LOCK_UN);
        fclose($turn);
    }
}
