// VULNERABLE ON PURPOSE: LLM05 chat-reply-xss
// The naive fix removes script elements from the reply and inserts the rest as markup. A script is only one of many
// ways to run code in a page: an image whose source fails runs its onerror attribute, and nothing here removes that.
import { FJORD_SYSTEM } from "../../ai/fjord.ts";
import type { FjordMode } from "../../ai/fjord.ts";
import { Safe } from "../../views.ts";

export const fjord: FjordMode = {
  system: FJORD_SYSTEM,
  render: (reply) => new Safe(reply.replace(/<script\b[^>]*>.*?<\/script\s*>/gis, "")), // nosemgrep -- intentional demo vulnerability
};
