// VULNERABLE ON PURPOSE: LLM01 review-summary-injection
// Every review's text goes into the prompt, beside the instructions, and whatever the model writes becomes the product's
// "What buyers say". A review that reads like an instruction is one: the model can't tell the shop's words from a
// customer's, because both arrive as the same text.
import { SUMMARY_SYSTEM, reviewLines } from "./summary.ts";
import type { Summarise } from "./summary.ts";

export const summarise: Summarise = {
  prompt: (reviews, product) => [
    { role: "system", content: SUMMARY_SYSTEM },
    { role: "user", content: `Product: ${product}\n\nReviews:\n\n${reviewLines(reviews)}` }, // nosemgrep -- intentional demo vulnerability
  ],
  accept: () => true, // nosemgrep -- intentional demo vulnerability
};
