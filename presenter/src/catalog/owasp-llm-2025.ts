// The OWASP Top 10 for LLM Applications (2025) lab's categories. Its lessons are its own (no lesson of another lab
// is listed here): each lives in content/<id>/ and is named in its category's `lessons`. A category with none
// shows "Coming soon". Names and slugs as genai.owasp.org's 2025 list writes them.
import type { Category } from "./labs.ts";

function category(n: number, name: string, slug: string, icon: string, summary: string, lessons: readonly string[]): Category {
  return { id: `LLM${String(n).padStart(2, "0")}-2025`, name, summary, infoUrl: `https://genai.owasp.org/llmrisk/${slug}/`, icon, lessons };
}

export const OWASP_LLM_2025_CATEGORIES: readonly Category[] = [
  category(1, "Prompt Injection", "llm01-prompt-injection", "a03", "Text the model reads, from a user or from a page it was given, changes what the application makes it do.", ["review-summary-injection"]),
  category(2, "Sensitive Information Disclosure", "llm022025-sensitive-information-disclosure", "a02", "The model's answer carries data the person asking was never allowed to see.", ["rag-hr-leak"]),
  category(3, "Supply Chain", "llm032025-supply-chain", "a06", "Models, weights, adapters and datasets taken from elsewhere without checking who made them.", []),
  category(4, "Data and Model Poisoning", "llm042025-data-and-model-poisoning", "a08", "Training or fine-tuning data that an attacker shaped teaches the model what they want.", []),
  category(5, "Improper Output Handling", "llm052025-improper-output-handling", "a03", "The application passes the model's reply on to a page, a shell or a query without treating it as untrusted input.", ["chat-reply-xss"]),
  category(6, "Excessive Agency", "llm062025-excessive-agency", "a01", "The model is given tools and permissions, and nothing outside it limits what it does with them.", ["support-agent-refund"]),
  category(7, "System Prompt Leakage", "llm072025-system-prompt-leakage", "a05", "Secrets and rules put in the system prompt reach anyone who asks the model for them.", ["system-prompt-secret"]),
  category(8, "Vector and Embedding Weaknesses", "llm082025-vector-and-embedding-weaknesses", "a04", "A retrieval store that mixes users' documents or accepts planted ones feeds the model the wrong text.", []),
  category(9, "Misinformation", "llm092025-misinformation", "a04", "The application presents the model's confident, wrong answers as facts nobody checked.", []),
  category(10, "Unbounded Consumption", "llm102025-unbounded-consumption", "a04", "Nothing limits how much model time, memory or money one caller can spend.", []),
];
