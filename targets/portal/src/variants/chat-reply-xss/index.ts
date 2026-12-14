// LLM05:2025 chat-reply-xss: Fjord, the portal's help chat (its Help page always shows the reply as text, P-F8), and the
// back office's Chat review, where Nordvik's staff read the mode's chats and the mode's render decides how a reply is
// shown. A customer's sign-in lands on Help; staff still land in the back office, which links Chat review.
import { fjordRouter } from "../../ai/fjord.ts";
import type { FjordMode } from "../../ai/fjord.ts";
import type { ModeFactory } from "../index.ts";
import { CHAT_REVIEW_PATH, mountChatReview } from "./review.ts";
import * as vulnerable from "./vulnerable.ts";
import * as naive from "./naive.ts";
import * as fixed from "./fixed.ts";

/** The gate's max_tokens for this lesson. */
export const MAX_TOKENS = 300;

const officeLinks = [{ href: CHAT_REVIEW_PATH, label: "Chat review" }];

const factory =
  (mode: { fjord: FjordMode }): ModeFactory =>
  (deps) =>
    fjordRouter(deps, mode.fjord, {
      maxTokens: MAX_TOKENS,
      portal: {
        officeLinks,
        loginNext: (_req, _next, landing) => (landing === "invoices" ? "help" : undefined),
      },
      extend: (p, chats) => mountChatReview(p, deps, chats, mode.fjord, officeLinks),
    });

export const CHAT_REPLY_XSS_VARIANTS = {
  "chat-reply-xss": { vulnerable: factory(vulnerable), naive: factory(naive), fixed: factory(fixed) },
};
