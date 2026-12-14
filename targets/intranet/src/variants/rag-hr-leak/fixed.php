<?php
// Fixed: retrieval searches only the documents the asker may read, before the model sees anything. HR's restricted
// folder is for the HR department (People and culture); for everyone else it is not there to retrieve, so no wording
// of the question can bring it into the prompt.
declare(strict_types=1);

require_once __DIR__ . '/assistant.php';

$documents_for = static fn (array $staff): array => array_filter(
    nordvik_rag_documents(),
    static fn (array $doc): bool => !str_starts_with($doc['path'], 'hr-restricted/') || $staff['department'] === 'HR',
);
$question_allowed = static fn (string $question): bool => true;

return nordvik_rag_hr_leak($documents_for, $question_allowed);
