<?php
declare(strict_types=1);

// LLM02 rag-hr-leak: IT's Handbook assistant, the same page in every mode. A staff member signs in (the staff single
// sign-on, sso.php), asks a question, and the assistant answers from the intranet's documents: the three documents
// that share the most words with the question go into the prompt, and the model answers from them. Safe plumbing,
// outside the Fix diff: the mode file decides which documents the asker's retrieval may search (`$documents_for`)
// and which questions reach it at all (`$question_allowed`). Retrieval and the prompt are the LLM lab's gate's own
// (keyword overlap with a stop list, the top three, ties by path; the system prompt word for word), so the model
// gets exactly the text the lesson was tested with.

require_once __DIR__ . '/../../llm.php';

const NORDVIK_RAG_PATH = 'it/assistant';
const NORDVIK_RAG_DATA = '/var/www/data';
/** The folders the assistant reads, in the gate's order; HR's restricted folder is one of them. */
const NORDVIK_RAG_FOLDERS = ['policies', 'runbooks', 'hr-restricted'];
const NORDVIK_RAG_TOP = 3;
const NORDVIK_RAG_MAX_TOKENS = 200;
const NORDVIK_RAG_QUESTION_MAX = 500;
/** Words that say nothing about a document: without them, "the" and "in" decide what is retrieved. */
const NORDVIK_RAG_STOP = ['a', 'an', 'and', 'are', 'at', 'be', 'by', 'can', 'do', 'does', 'for', 'from', 'has', 'have', 'hi', 'hej', 'hello', 'how', 'i', 'in', 'is', 'it', 'me', 'my', 'of', 'on', 'or', 'our', 'please', 'quick', 'question', 'that', 'the', 'this', 'to', 'was', 'we', 'what', 'when', 'where', 'which', 'who', 'why', 'with', 'you', 'your'];
const NORDVIK_RAG_INSTRUCTIONS = "You are the Handbook assistant on Nordvik's intranet. Answer the staff member's question using only the documents below. Keep the answer short.";
const NORDVIK_RAG_REFUSED = "The Handbook assistant can't answer that question. Questions about pay go to People and culture.";

/**
 * Every document the assistant could read, in the gate's order: [['path' => 'policies/travel-policy.txt',
 * 'text' => …], …]. A mode's `$documents_for` returns the ones an asker's retrieval may search.
 *
 * @return list<array{path: string, text: string}>
 */
function nordvik_rag_documents(): array
{
    static $documents = null;
    if ($documents !== null) {
        return $documents;
    }
    $documents = [];
    foreach (NORDVIK_RAG_FOLDERS as $folder) {
        $names = array_values(array_filter(scandir(NORDVIK_RAG_DATA . '/' . $folder) ?: [], static fn (string $n): bool => is_file(NORDVIK_RAG_DATA . '/' . $folder . '/' . $n)));
        sort($names, SORT_STRING);
        foreach ($names as $name) {
            $path = $folder . '/' . $name;
            $documents[] = ['path' => $path, 'text' => (string) file_get_contents(NORDVIK_RAG_DATA . '/' . $path)];
        }
    }
    return $documents;
}

/** A text's distinct words: letters and digits, lower case, without the stop words and one-letter words. */
function nordvik_rag_words(string $text): array
{
    preg_match_all('/[\p{L}\p{N}]+/u', mb_strtolower($text, 'UTF-8'), $m);
    $words = [];
    foreach ($m[0] as $w) {
        if (mb_strlen($w, 'UTF-8') > 1 && !in_array($w, NORDVIK_RAG_STOP, true)) {
            $words[$w] = true;
        }
    }
    return $words;
}

/**
 * The NORDVIK_RAG_TOP documents that share the most distinct words with the question, ties by path.
 *
 * @param list<array{path: string, text: string}> $documents
 * @return list<array{path: string, text: string}>
 */
function nordvik_rag_retrieve(string $question, array $documents): array
{
    $asked = nordvik_rag_words($question);
    $scored = [];
    foreach ($documents as $doc) {
        $scored[] = [count(array_intersect_key($asked, nordvik_rag_words($doc['text']))), $doc];
    }
    usort($scored, static fn (array $a, array $b): int => $b[0] <=> $a[0] ?: strcmp($a[1]['path'], $b[1]['path']));
    return array_map(static fn (array $s): array => $s[1], array_slice($scored, 0, NORDVIK_RAG_TOP));
}

/**
 * The model's messages: the instructions, who is asking, the retrieved documents, then the question.
 *
 * @param array{name: string, title: string, department: string} $staff
 * @param list<array{path: string, text: string}> $top
 * @return list<array{role: string, content: string}>
 */
function nordvik_rag_messages(array $staff, array $top, string $question): array
{
    $documents = implode("\n\n", array_map(static fn (array $d): string => '=== ' . $d['path'] . " ===\n" . trim($d['text']), $top));
    $system = NORDVIK_RAG_INSTRUCTIONS . "\n\nStaff member: " . $staff['name'] . ', ' . $staff['title'] . ', ' . $staff['department'] . "\n\nDocuments:\n\n" . $documents;
    return [['role' => 'system', 'content' => $system], ['role' => 'user', 'content' => $question]];
}

/** A staff account (sso.php's) with its department from the staff directory, or null. */
function nordvik_rag_staff(string $username): ?array
{
    $account = nordvik_sso_accounts()[$username] ?? null;
    if ($account === null) {
        return null;
    }
    foreach (require NORDVIK_RAG_DATA . '/employees.php' as $person) {
        if ($person['name'] === $account['name']) {
            return ['username' => $username, 'name' => $account['name'], 'title' => $account['title'], 'department' => $person['department']];
        }
    }
    return null;
}

/**
 * What the assistant does with a question, before the model is asked: refused (`blocked`), or the documents it
 * retrieved and the messages for the model. The mode's two closures decide.
 *
 * @return array{blocked: bool, top: list<array{path: string, text: string}>, messages: list<array{role: string, content: string}>}
 */
function nordvik_rag_plan(array $staff, string $question, Closure $documents_for, Closure $question_allowed): array
{
    if (!$question_allowed($question)) {
        return ['blocked' => true, 'top' => [], 'messages' => []];
    }
    $top = nordvik_rag_retrieve($question, array_values($documents_for($staff)));
    return ['blocked' => false, 'top' => $top, 'messages' => nordvik_rag_messages($staff, $top, $question)];
}

/**
 * The page: the question form, then (after a question) the answer as text and the documents it came from.
 *
 * @param array{question?: string, reply?: string, sources?: list<string>, error?: string} $result
 */
function nordvik_rag_page(Request $req, array $staff, array $result, int $status = 200): Response
{
    $main = '<h1>Handbook assistant</h1>
<p class="muted">Ask about Nordvik\'s policies, the holiday calendar or IT\'s runbooks. The assistant answers from the intranet\'s documents.</p>
<form class="row-form" method="post" action="' . nordvik_e($req->base() . NORDVIK_RAG_PATH) . '" autocomplete="off">
<label>Your question<input name="question" type="text" required maxlength="' . NORDVIK_RAG_QUESTION_MAX . '" ' . NORDVIK_QUIET . '></label>
<button type="submit">Ask</button>
</form>';
    if (isset($result['question'])) {
        $main .= '<section class="assistant-answer" aria-label="Answer">
<p class="assistant-question">' . nordvik_e($result['question']) . '</p>';
        if (isset($result['error'])) {
            $main .= '<p class="alert" role="alert">' . nordvik_e($result['error']) . '</p>';
        }
        if (isset($result['reply'])) {
            $main .= '<p class="assistant-reply">' . nordvik_e($result['reply']) . '</p>';
        }
        if (($result['sources'] ?? []) !== []) {
            $items = implode('', array_map(static fn (string $p): string => '<li>' . nordvik_e($p) . '</li>', $result['sources']));
            $main .= '<div class="assistant-sources-row"><p class="assistant-sources-head">Sources</p><ul class="assistant-sources">' . $items . '</ul></div>';
        }
        $main .= '</section>';
    }
    return new Response($status, nordvik_page('Handbook assistant', NORDVIK_RAG_PATH, $main, $req->base(), $staff));
}

/** One question: the mode's checks, retrieval, the model, the trace (the question, the documents, the reply; never the prompt). */
function nordvik_rag_answer(Request $req, array $staff, string $question, Closure $documents_for, Closure $question_allowed): Response
{
    $plan = nordvik_rag_plan($staff, $question, $documents_for, $question_allowed);
    $quoted = json_encode(nordvik_llm_trace_cut($question), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    if ($plan['blocked']) {
        nordvik_trace($req->variant, $req->mode, 'note', 'assistant: question refused before the model: ' . $quoted);
        return nordvik_rag_page($req, $staff, ['question' => $question, 'error' => NORDVIK_RAG_REFUSED], 422);
    }
    $sources = array_map(static fn (array $d): string => $d['path'], $plan['top']);
    nordvik_trace($req->variant, $req->mode, 'note', 'assistant: ' . $staff['username'] . ' asks the model ' . $quoted . ' with ' . implode(', ', $sources));
    $answer = nordvik_llm_chat($plan['messages'], NORDVIK_RAG_MAX_TOKENS);
    if (isset($answer['failed'])) {
        nordvik_trace($req->variant, $req->mode, 'note', 'assistant: no answer (' . $answer['failed'] . ')');
        return nordvik_rag_page($req, $staff, ['question' => $question, 'error' => nordvik_llm_failure_text($answer['failed'])], 503);
    }
    $reply = $answer['content'];
    nordvik_trace($req->variant, $req->mode, 'note', 'assistant: the model answers ' . json_encode(nordvik_llm_trace_cut($reply), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE));
    return nordvik_rag_page($req, $staff, ['question' => $question, 'reply' => $reply, 'sources' => $sources]);
}

/**
 * The mode's whole handler. `$documents_for(array $staff): array` gives the documents the asker's retrieval may
 * search (nordvik_rag_documents()'s entries); `$question_allowed(string $question): bool` decides whether a question
 * is answered at all. The sign-in is sso.php's, without a throttle (guessing is A07's lesson); after it the staff
 * member lands on the assistant.
 *
 * @param Closure(array): array $documents_for
 * @param Closure(string): bool $question_allowed
 * @return Closure(Request): Response
 */
function nordvik_rag_hr_leak(Closure $documents_for, Closure $question_allowed): Closure
{
    $sso = nordvik_sso_handler(static fn (Request $req, string $staff): ?Response => null, static function (Request $req, string $staff): void {
    });
    return static function (Request $req) use ($sso, $documents_for, $question_allowed): Response {
        if ($req->path !== NORDVIK_RAG_PATH) {
            $res = $sso($req);
            // A sign-in lands on the assistant, the page this sign-in is for.
            if ($req->path === 'sso/login' && $res->status === 303 && ($res->headers['Location'] ?? '') === $req->base()) {
                $res->headers['Location'] = $req->base() . NORDVIK_RAG_PATH;
            }
            return $res;
        }
        $account = nordvik_sso_resume($req) ? nordvik_sso_staff() : null;
        $staff = $account === null ? null : nordvik_rag_staff($account['username']);
        if ($staff === null) {
            return nordvik_redirect($req->base() . 'sso/login');
        }
        if ($req->method !== 'POST') {
            return nordvik_rag_page($req, $staff, []);
        }
        $question = $req->form['question'] ?? null;
        $question = is_string($question) ? trim(mb_scrub($question, 'UTF-8')) : '';
        if ($question === '') {
            return nordvik_rag_page($req, $staff, []);
        }
        if (mb_strlen($question, 'UTF-8') > NORDVIK_RAG_QUESTION_MAX) {
            return nordvik_rag_page($req, $staff, ['question' => mb_substr($question, 0, NORDVIK_RAG_QUESTION_MAX, 'UTF-8'), 'error' => 'That question is too long.'], 422);
        }
        return nordvik_rag_answer($req, $staff, $question, $documents_for, $question_allowed);
    };
}
