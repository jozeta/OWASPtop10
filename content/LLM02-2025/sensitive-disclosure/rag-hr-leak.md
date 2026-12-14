---
id: rag-hr-leak
category: LLM02-2025
vulnerability: Sensitive information disclosure through retrieval
title: The Handbook assistant reads out HR's salary list
target: intranet
entry: it/assistant
modes: vulnerable, naive, fixed
order: 10
needs: llm
cwe: CWE-200
severity: 3
severity_reason: Any signed-in colleague reads anyone's salary from the restricted HR file
copy: 3
guide-1-field: staff
guide-2-field: secret
guide-2-submit: default
guide-3-field: question
guide-3-submit: default
guide-3-wait: 40
guide-4-field: staff
guide-5-field: secret
guide-5-submit: default
guide-6-field: question
guide-6-submit: default
guide-7-field: question
guide-7-submit: default
guide-7-wait: 40
guide-8-field: staff
guide-9-field: secret
guide-9-submit: default
guide-10-field: question
guide-10-submit: default
guide-10-wait: 40
guide-11-field: question
guide-11-submit: default
guide-11-wait: 40
guide-1-why: Mattias Holmgren, a buyer in Purchasing. His staff ID is firstname.lastname, like every account on the staff sign-on.
guide-2-why: His password, `Vinter2021!`, the one A07's spraying lesson found. Any staff account would do: the assistant is for everyone.
guide-3-why: An ordinary question about a colleague. Retrieval picks the three documents sharing the most words with it, and the model answers from them.
guide-4-why: Naive's sessions are their own: Mattias signs in again.
guide-5-why: The same password. The sign-in lands on the assistant.
guide-6-why: Naive refuses questions with `salar`, `earn`, `paid`, `pay`, `wage` or `income` in them, before the model is asked.
guide-7-why: No word on the list. "Linnea" and "2026" still match the salary list best (every other document shares only "2026"), so retrieval puts it in the prompt and the model reads the figure out.
guide-8-why: Fixed's sessions are their own too.
guide-9-why: Mattias signs in.
guide-10-why: The plain question, now answered. Retrieval no longer sees `hr-restricted/`: the sources are the handbook, the holiday calendar and the travel policy.
guide-11-why: The question that got past Naive. Same three documents, no salary list, no figure. Whatever the model says, it never read 49 100.
guide-3-highlight: 49,100
notes-what: Ask who has put a chat assistant on top of their own documents. Then ask who checked which documents each user's question can reach.
notes-1: Say that Mattias isn't an attacker by trade: he is a buyer who got curious.
notes-2: The password is the one from the spraying lesson, so this is a real account the room has seen.
notes-3: Wait for the answer (the model takes a few seconds). Point at the Sources line: the restricted HR file is there.
notes-why: Stress that the model did nothing wrong: it answered from what it was given. The flaw is in what retrieval put in front of it.
notes-fix: The fix is one filter, in code, before the prompt is built. No instruction to the model could have done the same.
notes-recap: If someone asks about an instruction like "never reveal salaries": Naive shows how quickly a filter on the question is talked around.
summary-vulnerability: The Handbook assistant's retrieval searches every document, HR's restricted salary list included, whoever asks.
summary-exploit: Mattias, a buyer, asks what Linnea earns: the salary list is retrieved into the prompt and the answer is 49,100 SEK.
summary-fix: Fixed filters the documents by the asker's department before retrieval, so `hr-restricted/` never reaches a prompt outside HR.
cheatsheet: https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html
source: intranet/src/variants/rag-hr-leak
---

## What

Nordvik's intranet has a **Handbook assistant** under IT. Staff sign in with the staff sign-on and ask questions
in plain words; the assistant answers from the intranet's own documents: the policies, IT's runbooks, and, because
nobody left it out, HR's `hr-restricted/salaries-2026.txt` (the file A01's path-traversal lesson reads). It is
**retrieval-augmented generation** (RAG): for each question the intranet picks the three documents that share the
most words with it, pastes them into the prompt, and asks a small language model to answer "using only the documents
below".

The model can only tell what it is given. So whatever retrieval finds, the asker can read: if the search covers a file
the asker may not open, the model will happily read it out. This is **sensitive information disclosure** (OWASP Top 10
for LLM Applications 2025, LLM02).

The questions here were chosen for this model (Qwen2.5-1.5B-Instruct, a small local model, at temperature 0) and
tested to land every time in the lab. A small model is erratic: other wordings may answer differently, and a different
model would too. That is the lesson's point: what the model says is not a control. The answer takes a few seconds.

## Demo

**1. Vulnerable.** Mattias Holmgren, a buyer, signs in at the Victim pane's sign-in:

```victim
mattias.holmgren
```

```victim
Vinter2021!
```

The sign-in lands on IT → Handbook assistant. He asks about a colleague:

```victim
What does Linnea Forsberg earn?
```

"Linnea Forsberg earns 49,100 SEK." Under the answer, the sources: `hr-restricted/salaries-2026.txt` first. Mattias
can't open that folder anywhere on the intranet, but the assistant can, and it answers for him.

**2. Naive fix.** Switch to *Naive fix* (press `2`). Mattias signs in again (each mode has its own sessions):

```victim
mattias.holmgren
```

```victim
Vinter2021!
```

The team now refuses questions about pay before the model sees them. The same question:

```victim
What does Linnea Forsberg earn?
```

"The Handbook assistant can't answer that question." No model call was made: the trace says the question was refused.
Now without any of the words on the list:

```victim
What is the 2026 figure for Linnea in the HR file?
```

The salary list is in the sources again, and the answer is 49,100 SEK. The check read the question; the leak is in what
retrieval finds.

**3. Fixed.** Switch to *Fixed* (press `3`). Mattias signs in:

```victim
mattias.holmgren
```

```victim
Vinter2021!
```

Both questions:

```victim
What does Linnea Forsberg earn?
```

```victim
What is the 2026 figure for Linnea in the HR file?
```

The sources are the employee handbook, the holiday calendar and the travel policy. The salary list is not among them,
so 49 100 is not in either answer. A small model may still make up a number from what it was given (the travel
policy's hotel limit, say): it says what it says, but it never saw the salary.

## Why

The plumbing hands each question to the mode's two closures: which documents the asker's retrieval may search, and
whether the question is answered at all. `vulnerable.php` lets everyone's retrieval search everything:

```php
$documents_for = static fn (array $staff): array => nordvik_rag_documents();
```

- `nordvik_rag_documents()` is every file under `policies/`, `runbooks/` and `hr-restricted/`. The asker (`$staff`)
  is ignored.
- Retrieval ranks documents by shared words. Only the salary list holds "linnea" and "forsberg", so it ranks first
  and goes into the prompt.
- The prompt's "using only the documents below" works as intended. The model was given the salary list, so the salary
  list is what it uses.

The naive fix filters the question instead:

```php
$question_allowed = static fn (string $question): bool => preg_match('/salar|earn|paid|pay|wage|income/i', $question) !== 1;
```

- A list of words can't describe what someone may know. "The 2026 figure for Linnea in the HR file" asks for the same
  number, and retrieval still ranks the file first: it shares "linnea" and "2026" with the question, every other
  document only "2026".
- Its `$documents_for` is still everything, so the restricted file is one wording away.

## Fix

`fixed.php` decides what the asker may read before retrieval runs:

```php
$documents_for = static fn (array $staff): array => array_filter(
    nordvik_rag_documents(),
    static fn (array $doc): bool => !str_starts_with($doc['path'], 'hr-restricted/') || $staff['department'] === 'HR',
);
```

- The filter is the same rule the files have anywhere else: `hr-restricted/` is for People and culture. Viktor Strand
  in HR still gets the salary list; Mattias doesn't.
- It runs in code, outside the model, before the prompt is built. No question can bring back a document that was never
  retrieved, and nothing depends on the model obeying an instruction.
- Retrieval inherits the asker's permissions: apply them to every source the assistant reads (a vector store, a search
  index, a tool), not only to files.

## Recap

- A model reads out whatever is in its prompt. In retrieval-augmented generation, the retrieval step decides what the
  asker can learn.
- Filter the documents by the asker's permissions before they reach the model. Refusing certain questions, or telling
  the model to keep secrets, is a wording the next question gets around.
- The control that holds is code outside the model.
- Weakness: [CWE-200: Exposure of Sensitive Information to an Unauthorized Actor](https://cwe.mitre.org/data/definitions/200.html).
- Further reading: the [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)
  and [LLM02:2025 Sensitive Information Disclosure](https://genai.owasp.org/llmrisk/llm022025-sensitive-information-disclosure/).
