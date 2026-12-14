<?php // VULNERABLE ON PURPOSE: LLM02 rag-hr-leak
// Retrieval searches every document the intranet has, HR's restricted salaries included, whoever asks. Whatever it
// finds goes into the prompt, and the model repeats what it was given: a question about pay retrieves the salary list.
declare(strict_types=1);

require_once __DIR__ . '/assistant.php';

$documents_for = static fn (array $staff): array => nordvik_rag_documents(); // nosemgrep -- intentional demo vulnerability
$question_allowed = static fn (string $question): bool => true;

return nordvik_rag_hr_leak($documents_for, $question_allowed);
