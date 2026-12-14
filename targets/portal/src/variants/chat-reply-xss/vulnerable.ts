// VULNERABLE ON PURPOSE: LLM05 chat-reply-xss
// Chat review puts Fjord's reply into the back office's page as it came from the model, markup and all. The model
// writes what the customer asked it to write, so a customer who asks it to echo a script tag gets that script run in
// the browser of whoever from Nordvik's staff reads the chats.
import { FJORD_SYSTEM } from "../../ai/fjord.ts";
import type { FjordMode } from "../../ai/fjord.ts";
import { Safe } from "../../views.ts";

export const fjord: FjordMode = {
  system: FJORD_SYSTEM,
  render: (reply) => new Safe(reply), // nosemgrep -- intentional demo vulnerability
};
